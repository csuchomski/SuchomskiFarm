import { supabase } from "./supabase";

/**
 * The storefront side. A customer is a real Supabase account with a
 * public.profiles row of role 'customer' — not a farm_members row, so none
 * of the herd/business membership applies to them.
 */

export interface CustomerProfile {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  role: string;
  /** When they deleted their account in the store (080). The row and their
   * history stay; null means active. Optional for a row read before 080. */
  deleted_at?: string | null;
}

export interface ShopProduct {
  id: number;
  name: string;
  unit: string;
  price: number | null;
  /** Milk, eggs, meat… — what the weekly-pickup dropdown steps by. Null on a
   * product migration 008's conservative backfill didn't type, which is why
   * stepFor() falls back to the unit. */
  type_code: string | null;
  /** Which store this belongs to. Needed when a customer starts a weekly
   * pickup: schedules are business-scoped since migration 019, the same way
   * orders have been since 010. */
  business_id: number;
  /** How many of the farm's jars one unit goes home in — 2 for milk by the
   * gallon. Null for anything not sold in jars. See lib/jars.ts. */
  jars_per_unit: number | null;
  /** What a customer can reserve: stock less what's reserved and what's held
   * for weekly pickups coming up. The database's own figure (product_stats). */
  available: number;
  /** The farm's choice to take it off the shelf while none is available (097). */
  hide_when_empty?: boolean;
}

/** On the shelf: everything, except what the farm hides while it's out. */
export const onShelf = (p: Pick<ShopProduct, "available" | "hide_when_empty">): boolean =>
  !(p.hide_when_empty && p.available <= 0);

export interface CustomerOrder {
  id: number;
  product_id: number;
  quantity: number;
  status: string;
  reserved_date: string | null;
  picked_up_date: string | null;
  cancelled_date: string | null;
  unit_price: number | null;
  total_cost: number | null;
  /** What was actually handed over, and how. Both null on an order the
   * farmer completed without recording a payment — five of the nine orders
   * on file predate pricing entirely. */
  amount_paid: number | null;
  payment_method: string | null;
}

/**
 * The day a past order finished — collected, or failing that cancelled.
 *
 * Local, not UTC. `picked_up_date` is a timestamptz, and slicing the ISO
 * string would put a 7pm Wisconsin pickup on the following day, which is
 * neither what happened nor what the row next to it renders.
 */
export function historyDate(order: Pick<CustomerOrder, "picked_up_date" | "cancelled_date">): string | null {
  const iso = order.picked_up_date ?? order.cancelled_date;
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface HistoryDay {
  /** Local yyyy-mm-dd, which is what the heading renders and what the
   * ordering sorts on. */
  date: string;
  orders: CustomerOrder[];
  /**
   * What the collected orders that day came to, or null when none of them
   * carried a price. Zero and null are different answers: zero would say
   * the day was free.
   */
  total: number | null;
}

/**
 * Past orders as days, newest first.
 *
 * Sorted on the day the order finished rather than the day it was reserved,
 * which is the order they arrive in — a reservation made in May and
 * collected in July belongs under July.
 */
export function groupByDate(orders: CustomerOrder[]): HistoryDay[] {
  const days = new Map<string, CustomerOrder[]>();
  for (const o of orders) {
    const date = historyDate(o);
    if (!date) continue;
    const bucket = days.get(date);
    if (bucket) bucket.push(o);
    else days.set(date, [o]);
  }

  return [...days.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([date, dayOrders]) => {
      const priced = dayOrders.filter((o) => o.picked_up_date && o.total_cost !== null);
      return {
        date,
        orders: dayOrders,
        total: priced.length === 0 ? null : Math.round(priced.reduce((s, o) => s + Number(o.total_cost), 0) * 100) / 100,
      };
    });
}

/**
 * The gap between what a collected order cost and what was paid for it, or
 * null when there's nothing to compare.
 *
 * Deliberately mirrors `owed` in totalsOf: an unpriced order contributes
 * nothing rather than reading as a debt, and a sub-cent difference is a
 * rounding sliver rather than money. Negative means overpaid, which is worth
 * showing rather than clamping — a customer who handed over $20 for a $15
 * pickup should see that on their own history.
 */
export function outstanding(
  order: Pick<CustomerOrder, "total_cost" | "amount_paid" | "picked_up_date">,
): number | null {
  if (!order.picked_up_date) return null;
  if (order.total_cost === null || order.amount_paid === null) return null;
  const gap = Number(order.total_cost) - Number(order.amount_paid);
  return Math.abs(gap) <= 0.005 ? 0 : Math.round(gap * 100) / 100;
}

export async function fetchProfile(userId: string): Promise<CustomerProfile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, email, phone, role, deleted_at")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`profiles: ${error.message}`);
  return data as CustomerProfile | null;
}

/** What a customer can change about themselves. Not their email: that's what
 * they sign in with, and changing it is Supabase's own confirmation flow. */
export interface MyDetails {
  firstName: string;
  lastName: string;
  phone: string;
}

export function validateMyDetails(d: MyDetails): string | null {
  if (d.firstName.trim() === "" && d.lastName.trim() === "") return "Tell us your name.";
  return null;
}

/**
 * Their own name and phone. A plain update: "update own profile" and the
 * column grants from 024 already allow exactly these.
 *
 * A login can be without a profile row — the farm deleting a customer with
 * no orders removes the row and leaves the login. Saving then creates it,
 * as signing up would have ("insert own profile as customer"), so the name
 * isn't silently dropped.
 */
export async function updateMyDetails(userId: string, email: string | null, d: MyDetails): Promise<void> {
  const fields = {
    first_name: d.firstName.trim(),
    last_name: d.lastName.trim(),
    // Blank is "no phone", not an empty string on file.
    phone: d.phone.trim() === "" ? null : d.phone.trim(),
  };
  const { data, error } = await supabase.from("profiles").update(fields).eq("id", userId).select("id");
  if (error) throw new Error(error.message);
  if ((data ?? []).length > 0) return;
  const { error: insertError } = await supabase
    .from("profiles")
    .insert({ id: userId, email: email ?? "", role: BUYER_ROLE, ...fields });
  if (insertError) throw new Error(insertError.message);
}

/**
 * Delete the account, which keeps it (080): marks it deleted, cancels their
 * open reservations and weekly pickups, and tells the farm. Nothing is
 * removed, and the farm still sees their history.
 */
export async function deleteMyAccount(): Promise<void> {
  const { error } = await supabase.rpc("delete_my_account");
  if (error) throw new Error(error.message);
}

/** Undo it. Cancelled pickups stay cancelled. */
export async function restoreMyAccount(): Promise<void> {
  const { error } = await supabase.rpc("restore_my_account");
  if (error) throw new Error(error.message);
}

/**
 * Everything for sale, and how much of each can be reserved.
 *
 * `shoppable` rather than a sum of batches: a customer can't read other
 * people's weekly orders, so only the database can take the hold off — and
 * it's the same limit reserve_product() enforces.
 */
export async function fetchShop(): Promise<ShopProduct[]> {
  const [productsRes, statsRes] = await Promise.all([
    supabase.from("products").select("id, name, unit, price, business_id, type_code, jars_per_unit, hide_when_empty").order("name"),
    supabase.rpc("product_stats"),
  ]);
  if (productsRes.error) throw new Error(`products: ${productsRes.error.message}`);
  if (statsRes.error) throw new Error(`product_stats: ${statsRes.error.message}`);

  const stats = (statsRes.data ?? []) as { product_id: number; shoppable: number }[];
  const shoppable = new Map(stats.map((s) => [s.product_id, Number(s.shoppable)]));

  return ((productsRes.data ?? []) as Omit<ShopProduct, "available">[]).map((p) => {
    return {
      ...p,
      jars_per_unit: p.jars_per_unit == null ? null : Number(p.jars_per_unit),
      available: Math.round((shoppable.get(p.id) ?? 0) * 1000) / 1000,
    };
  });
}

/** One farm whose products are on the shop's shelves. */
export interface ShopFarm {
  id: number;
  name: string;
}

/**
 * Names for the farms the shop is showing products from.
 *
 * `businesses` is readable only by a farm's own people, so a customer could
 * see a product's business_id and never its farm's name. shop_farm_names
 * (migration 074) answers only for farms whose products the shop may show
 * anyway — store switched on, or the caller is one of the farm's people.
 */
export async function fetchShopFarmNames(ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.rpc("shop_farm_names", { p_ids: ids });
  if (error) throw new Error(`shop_farm_names: ${error.message}`);
  return new Map(((data ?? []) as ShopFarm[]).map((f) => [Number(f.id), f.name]));
}

/** The farms on the shelves, by name. A farm the lookup didn't name still
 *  gets a line rather than vanishing along with its products. */
export function shopFarms(products: Pick<ShopProduct, "business_id">[], names: Map<number, string>): ShopFarm[] {
  const ids = [...new Set(products.map((p) => p.business_id))];
  return ids
    .map((id) => ({ id, name: names.get(id) ?? `Farm ${id}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Which farm's shelves to show. The one picked here last time, if it is
 * still on offer; otherwise the farm chosen in the app's top bar; otherwise
 * the first by name. Null only when there are no farms at all.
 */
export function chooseShopFarm(
  farms: ShopFarm[],
  remembered: number | null,
  preferred: number | null,
): number | null {
  const has = (id: number | null) => id !== null && farms.some((f) => f.id === id);
  if (has(remembered)) return remembered;
  if (has(preferred)) return preferred;
  return farms[0]?.id ?? null;
}

/**
 * The farms this person works on — owner or helper — by business id. In the
 * store that's what tells the farm's own people from its customers: a
 * customer is a member of no farm. Read from their own membership rows,
 * which RLS lets anyone signed in see. Empty, rather than an error, if it
 * can't be read: the only thing it decides is a link back to Grazerbook.
 */
export async function fetchMyFarmIds(userId: string): Promise<Set<number>> {
  const { data, error } = await supabase.from("business_members").select("business_id").eq("user_id", userId);
  if (error) return new Set();
  return new Set(((data ?? []) as { business_id: number }[]).map((r) => Number(r.business_id)));
}

export async function fetchMyOrders(userId: string): Promise<CustomerOrder[]> {
  const { data, error } = await supabase
    .from("orders")
    .select(
      "id, product_id, quantity, status, reserved_date, picked_up_date, cancelled_date, unit_price, total_cost, amount_paid, payment_method",
    )
    .eq("customer_id", userId)
    .order("reserved_date", { ascending: false });
  if (error) throw new Error(`orders: ${error.message}`);
  return (data ?? []) as CustomerOrder[];
}

/**
 * Reserving goes through the database, not an insert: availability check,
 * order creation and holding the stock have to be one operation, or two
 * people reserving the last gallon both succeed.
 *
 * reserve_product(product, quantity, customer) predates this app and does
 * more than an insert would — it won't sell stock already promised to an
 * upcoming weekly schedule, and it lets a farmer reserve on someone else's
 * behalf. All three arguments are passed explicitly: the third is what
 * distinguishes it from the duplicate 011 mistakenly added, and passing it
 * keeps the call unambiguous even if another overload appears.
 */
export async function reserve(input: {
  productId: number;
  quantity: number;
  /** A farmer reserving for a customer. Null means "for me". */
  forCustomerId?: string | null;
}): Promise<number> {
  const { data, error } = await supabase.rpc("reserve_product", {
    p_product_id: input.productId,
    p_quantity: input.quantity,
    p_customer: input.forCustomerId ?? null,
  });
  if (error) throw new Error(error.message);
  return data as number;
}

/**
 * Cancelling goes through a function rather than an update, because RLS
 * gates rows and not columns: a policy letting customers update their own
 * orders would also let them rewrite unit_price or mark themselves as having
 * collected. See migration 009.
 */
export async function cancelOrder(orderId: number): Promise<void> {
  const { error } = await supabase.rpc("cancel_my_order", { order_id: orderId });
  if (error) throw new Error(error.message);
}

/** Send the sign-up confirmation email again, back to the page they're on. */
export async function resendConfirmation(email: string): Promise<void> {
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: email.trim(),
    options: { emailRedirectTo: window.location.origin + window.location.pathname },
  });
  if (error) throw new Error(error.message);
}

/** The role this database gives a shop customer. Not "customer" — the live
 * rows use 'buyer', and is_farmer() keys off 'farmer'. */
export const BUYER_ROLE = "buyer";

export async function signUpCustomer(input: {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone: string;
}) {
  const { data, error } = await supabase.auth.signUp({
    email: input.email,
    password: input.password,
    // Back to the page they signed up on — suchomskifarm.com/store/, or
    // grazerbook.com — without the #/route, which Supabase's own fragment
    // would collide with. Supabase only follows it for an address listed in
    // its auth settings, and falls back to the project's site URL otherwise.
    options: {
      emailRedirectTo: window.location.origin + window.location.pathname,
      // The trigger that makes the profile (handle_new_user) copies these
      // from the new login. With email confirmation on there's no session to
      // write them with afterwards, so without this every new customer's
      // name and phone were lost and the farm saw only an email address.
      data: {
        first_name: input.firstName.trim(),
        last_name: input.lastName.trim(),
        phone: input.phone.trim() || null,
      },
    },
  });
  if (error) throw new Error(error.message);

  // No session when email confirmation is on, so nothing can be written as
  // this user yet. Whatever creates profiles server-side will have done so.
  //
  // An address that already has a confirmed account comes back looking the
  // same, but with no identities — and Supabase sends no email for it, so
  // "check your email" would send them to wait for nothing.
  if (!data.session || !data.user) {
    return { needsConfirmation: true, alreadyRegistered: (data.user?.identities ?? []).length === 0 };
  }

  // A trigger on auth.users appears to create the profile already — the row
  // for an account signed up through this form came back with role 'buyer',
  // which this code never sends. So fill in the name and phone the form
  // collected rather than inserting a duplicate, and treat a missing row as
  // the case to insert.
  const { data: existing } = await supabase.from("profiles").select("id").eq("id", data.user.id).maybeSingle();

  const fields = {
    first_name: input.firstName,
    last_name: input.lastName,
    email: input.email,
    phone: input.phone || null,
  };

  const { error: profileError } = existing
    ? await supabase.from("profiles").update(fields).eq("id", data.user.id)
    : await supabase.from("profiles").insert({ id: data.user.id, ...fields, role: BUYER_ROLE });

  // Don't fail the signup over this — the account exists and works; the
  // name is cosmetic and can be fixed later.
  if (profileError) return { needsConfirmation: false, profileWarning: profileError.message };
  return { needsConfirmation: false };
}
