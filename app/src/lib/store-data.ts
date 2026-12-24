import { supabase } from "./supabase";

/**
 * Real-data access for the Store screens: `public.products` and friends.
 *
 * Note this is a different `products` table than `herd.products` — the
 * public one is storefront goods (raw milk, eggs), the herd one is
 * veterinary drugs (withdrawal days, is_prescription). Same name, entirely
 * different things, and that's intentional per the farm's schema.
 */

export interface RealProduct {
  id: number;
  name: string;
  unit: string;
  price: number | null;
  /** A weekly production figure set by hand. product_stats() compares it
   * against a week of real production, so it is weekly, not daily — see
   * lib/forecast.ts, which divides it by seven. Null means "work it out
   * from history". */
  forecast_override: number | null;
  /** How many of the farm's jars one unit goes out in; null when it isn't
   * sold in jars. Set in the database, not from the product form. */
  jars_per_unit?: number | null;
  /** Its picture — a key from lib/product-icons. Null: worked out from
   * its type and name. */
  icon?: string | null;
  /** milk, eggs, meat… — see PRODUCT_TYPES. */
  type_code?: string | null;
  /** Off the store's shelf while nothing is available to buy (097). */
  hide_when_empty?: boolean;
}

export interface RealBatch {
  id: number;
  product_id: number;
  produced_date: string;
  quantity: number;
  reserved: number;
  herd_animal_id: string | null;
}

export interface RealDiscard {
  id: number;
  product_id: number | null;
  product_name: string;
  quantity: number;
  reason: string;
  batch_produced_date: string | null;
  /** The day's automatic personal-use remainder, rather than one entered. */
  auto_remainder?: boolean;
  /** When it was taken out. */
  created_at?: string | null;
}

export interface RealProductionRecord {
  id: string;
  animal_id: string;
  product_id: number;
  product_name: string;
  quantity: number;
  unit: string;
  produced_date: string;
  batch_id: number | null;
}

/** A product with its inventory position derived from batches. The mockup's
 * four columns map onto the schema like this:
 *   on hand      = sum(batch.quantity)
 *   claimed      = sum(batch.reserved)
 *   open to shop = on hand - claimed
 * Weekly pickups aren't in these: the forecasts start from open to shop and
 * take each pickup off themselves. withWeeklyHold() counts them, for display.
 */
export interface ProductWithInventory extends RealProduct {
  onHand: number;
  claimed: number;
  openToShop: number;
  batches: RealBatch[];
}

/**
 * Stock as the product pages show it, with the weekly hold counted as
 * reserved. Each batch's share is taken oldest first, as the pickup will.
 * Never more than is on hand, so stock = reserved + available.
 */
export function withWeeklyHold(
  p: Pick<ProductWithInventory, "onHand" | "claimed" | "openToShop" | "batches">,
  held: number,
): { reserved: number; available: number; heldByBatch: Map<number, number> } {
  const holding = Math.min(held, Math.max(0, Number(p.openToShop)));
  const heldByBatch = new Map<number, number>();
  let left = holding;
  for (const b of [...p.batches].sort((a, z) => a.produced_date.localeCompare(z.produced_date))) {
    const take = round3(Math.min(left, Math.max(0, Number(b.quantity) - Number(b.reserved))));
    if (take > 0) heldByBatch.set(b.id, take);
    left = round3(left - take);
  }
  return {
    reserved: round3(Number(p.claimed) + holding),
    available: round3(Number(p.openToShop) - holding),
    heldByBatch,
  };
}

export interface StoreData {
  products: ProductWithInventory[];
  discards: RealDiscard[];
  production: RealProductionRecord[];
}

/**
 * Which business's store this is. Migration 010 put business_id on products,
 * inventory_batches and orders; production records still hang off a farm.
 */
export interface StoreScope {
  businessId: number;
  farmId: string | null;
}

export async function fetchStoreData(scope: StoreScope): Promise<StoreData> {
  const { businessId, farmId } = scope;

  const [productsRes, batchesRes, discardsRes, productionRes] = await Promise.all([
    supabase
      .from("products")
      .select("id, name, unit, price, forecast_override, jars_per_unit, icon, type_code, hide_when_empty")
      .eq("business_id", businessId)
      .order("name"),
    supabase
      .from("inventory_batches")
      .select("id, product_id, produced_date, quantity, reserved, herd_animal_id")
      .eq("business_id", businessId),
    // Scoped server-side since migration 020 gave discards a business_id.
    // It used to be the one store table 010 missed, narrowed client-side by
    // matching product ids instead.
    supabase
      .from("discards")
      .select("id, product_id, product_name, quantity, reason, batch_produced_date, auto_remainder, created_at")
      .eq("business_id", businessId),
    farmId
      ? supabase
          .schema("herd")
          .from("production_records")
          .select("id, animal_id, product_id, product_name, quantity, unit, produced_date, batch_id")
          .eq("farm_id", farmId)
          // A milking taken back is kept, marked deleted (086): it isn't
          // where any stock came from.
          .is("deleted_at", null)
      : Promise.resolve({ data: [] as never[], error: null }),
  ]);

  for (const [label, res] of [
    ["products", productsRes],
    ["inventory_batches", batchesRes],
    ["discards", discardsRes],
    ["herd.production_records", productionRes],
  ] as const) {
    if (res.error) throw new Error(`${label}: ${res.error.message}`);
  }

  const batches = (batchesRes.data ?? []) as RealBatch[];

  const products: ProductWithInventory[] = ((productsRes.data ?? []) as RealProduct[]).map((p) => {
    const mine = batches.filter((b) => b.product_id === p.id);
    const onHand = round3(mine.reduce((s, b) => s + Number(b.quantity), 0));
    const claimed = round3(mine.reduce((s, b) => s + Number(b.reserved), 0));
    return {
      ...p,
      onHand,
      claimed,
      openToShop: round3(onHand - claimed),
      batches: mine.sort((a, b) => b.produced_date.localeCompare(a.produced_date)),
    };
  });

  return {
    products,
    discards: (discardsRes.data ?? []) as RealDiscard[],
    production: (productionRes.data ?? []) as RealProductionRecord[],
  };
}

function round3(n: number) {
  return Math.round(n * 1000) / 1000;
}

/**
 * Insert a new inventory batch.
 *
 * `businessId` is required, not optional. Since migration 010 the insert
 * policy is `with check (is_business_member(business_id))`, and
 * is_business_member(null) is false — so omitting it doesn't write an
 * unscoped row, it fails outright with:
 *
 *   new row violates row-level security policy for table "inventory_batches"
 *
 * `reserved` is NOT NULL in the schema, so it's always sent explicitly.
 */
export async function addInventoryBatch(input: {
  businessId: number;
  productId: number;
  producedDate: string;
  quantity: number;
  herdAnimalId?: string | null;
}): Promise<RealBatch> {
  const { data, error } = await supabase
    .from("inventory_batches")
    .insert({
      business_id: input.businessId,
      product_id: input.productId,
      produced_date: input.producedDate,
      quantity: input.quantity,
      reserved: 0,
      herd_animal_id: input.herdAnimalId ?? null,
    })
    .select("id, product_id, produced_date, quantity, reserved, herd_animal_id")
    .single();

  if (error) throw new Error(error.message);
  return data as RealBatch;
}

/** "$8.00 / gallon", or just the unit when the product has no price set. */
export function formatUnitPrice(p: RealProduct): string {
  if (p.price === null || p.price === undefined) return `— / ${p.unit}`;
  return `$${Number(p.price).toFixed(2)} / ${p.unit}`;
}

// ─── managing products ─────────────────────────────────────────────────

export interface ProductDraft {
  name: string;
  unit: string;
  price: string;
  /** Weekly production figure. Blank means "work it out from history" —
   * see lib/forecast.ts, which divides this by seven. */
  forecastOverride: string;
  typeCode: string;
  /** A key from lib/product-icons; blank for "work it out". */
  icon: string;
  /** Hide it in the store while none is available. */
  hideWhenEmpty: boolean;
}

/** type_code drives milk detection (lib/milkings findMilkProduct) and the
 * product-type lookup from migration 008. Free text in the schema; these are
 * the ones the app already understands. */
export const PRODUCT_TYPES = ["milk", "eggs", "meat", "soap", "other"] as const;

export function validateProduct(draft: ProductDraft): string | null {
  if (!draft.name.trim()) return "Give the product a name.";
  if (!draft.unit.trim()) return "What's it sold by — gallon, dozen, pound?";

  if (draft.price.trim() !== "") {
    const price = Number(draft.price);
    if (!Number.isFinite(price)) return "The price has to be a number.";
    if (price < 0) return "The price can't be negative.";
  }

  if (draft.forecastOverride.trim() !== "") {
    const f = Number(draft.forecastOverride);
    if (!Number.isFinite(f)) return "The weekly figure has to be a number.";
    if (f < 0) return "The weekly figure can't be negative.";
  }

  return null;
}

const productFields = (draft: ProductDraft) => ({
  name: draft.name.trim(),
  unit: draft.unit.trim(),
  // Null rather than 0: no price at all is a real state, and an order
  // priced at zero is not the same as one that couldn't be priced.
  price: draft.price.trim() === "" ? null : Number(draft.price),
  forecast_override: draft.forecastOverride.trim() === "" ? null : Number(draft.forecastOverride),
  type_code: draft.typeCode.trim() || null,
  icon: draft.icon.trim() || null,
  hide_when_empty: draft.hideWhenEmpty,
});

export async function createProduct(businessId: number, draft: ProductDraft): Promise<RealProduct> {
  const { data, error } = await supabase
    .from("products")
    .insert({ ...productFields(draft), business_id: businessId })
    .select("id, name, unit, price, forecast_override, jars_per_unit, icon, type_code, hide_when_empty")
    .single();
  if (error) throw new Error(error.message);
  return data as RealProduct;
}

export async function updateProduct(id: number, draft: ProductDraft): Promise<RealProduct> {
  const { data, error } = await supabase
    .from("products")
    .update(productFields(draft))
    .eq("id", id)
    .select("id, name, unit, price, forecast_override, jars_per_unit, icon, type_code, hide_when_empty")
    .single();
  if (error) throw new Error(error.message);
  return data as RealProduct;
}

/**
 * Put a batch right: the day it came in, how much (096). Not below what's
 * reserved from it, and not a batch made from milkings — those are changed
 * on the Milking page, where each cow's share is.
 */
export async function editInventoryBatch(input: { batchId: number; producedDate: string; quantity: number }): Promise<void> {
  const { error } = await supabase.rpc("edit_inventory_batch", {
    p_batch_id: input.batchId,
    p_produced_date: input.producedDate,
    p_quantity: input.quantity,
  });
  if (error) throw new Error(error.message);
}

// ─── discarding ────────────────────────────────────────────────────────

/** The only two the database accepts — discard_inventory raises on anything
 * else. Kept in lockstep with that check deliberately. */
/** Why stock came off the shelf. The first is the form's default. Must match
 * the list in public.discard_inventory (088). */
export const DISCARD_REASONS = ["Fed to bottle calf", "Kept for the house", "Fed to Pigs", "Poured out"] as const;
export type DiscardReason = (typeof DISCARD_REASONS)[number];

/**
 * Checked here so a mistake is a sentence rather than a plpgsql exception.
 * `available` is unreserved stock: discard_inventory won't touch anything
 * already promised to an order, and raises 'Not enough unreserved
 * inventory' rather than breaking a promise.
 */
export function validateDiscard(input: { quantity: string; reason: string; available: number }): string | null {
  const raw = input.quantity.trim();
  if (raw === "") return "How much is coming out of stock?";
  const qty = Number(raw);
  if (!Number.isFinite(qty)) return "The quantity has to be a number.";
  if (qty <= 0) return "Take out at least some of it.";
  if (qty > input.available) {
    return `Only ${input.available} unreserved — the rest is promised to an order.`;
  }
  if (!DISCARD_REASONS.includes(input.reason as DiscardReason)) {
    return `Pick a reason: ${DISCARD_REASONS.slice(0, -1).join(", ")} or ${DISCARD_REASONS[DISCARD_REASONS.length - 1]}.`;
  }
  return null;
}

export async function discardInventory(input: {
  productId: number;
  quantity: number;
  reason: DiscardReason;
  batchId?: number | null;
}): Promise<void> {
  const { error } = await supabase.rpc("discard_inventory", {
    p_product_id: input.productId,
    p_quantity: input.quantity,
    p_reason: input.reason,
    p_batch_id: input.batchId ?? null,
  });
  if (error) throw new Error(error.message);
}

// ─── showing a product ─────────────────────────────────────────────────

const SHORT_UNITS: Record<string, string> = {
  gallon: "gal",
  gallons: "gal",
  dozen: "doz",
  pound: "lb",
  pounds: "lb",
  quart: "qt",
  quarts: "qt",
  ounce: "oz",
  ounces: "oz",
};

/** "gal" for gallon, "doz" for dozen; anything else as it's written. */
export const shortUnit = (unit: string): string => SHORT_UNITS[unit.trim().toLowerCase()] ?? unit;

/** What a quantity of it is worth at today's price; null with no price. */
export function worth(quantity: number, price: number | null | undefined): number | null {
  if (price === null || price === undefined) return null;
  return Math.round(Number(quantity) * Number(price) * 100) / 100;
}

export const money = (n: number) =>
  `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "$10" for a whole price, "$7.50" otherwise. */
export const priceWords = (price: number | null | undefined) =>
  price === null || price === undefined ? "—" : Number.isInteger(Number(price)) ? `$${Number(price)}` : money(Number(price));

/** A product as its form starts out. */
export function draftOf(p: RealProduct): ProductDraft {
  return {
    name: p.name,
    unit: p.unit,
    price: p.price === null || p.price === undefined ? "" : String(p.price),
    forecastOverride: p.forecast_override === null || p.forecast_override === undefined ? "" : String(p.forecast_override),
    typeCode: p.type_code ?? "",
    icon: p.icon ?? "",
    hideWhenEmpty: p.hide_when_empty ?? false,
  };
}
