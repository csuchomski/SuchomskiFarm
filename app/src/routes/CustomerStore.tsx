import { useCallback, useEffect, useState } from "react";
import { CustomerShell, type CustomerTab } from "../components/shell/CustomerShell";
import { CustomerAuth } from "../components/auth/CustomerAuth";
import { Button, InfoTip, Pill } from "../components/ui";
import { useAuth, signOut } from "../lib/auth";
import { useOptionalWorkspace } from "../lib/workspace";
import { AccountDetailsForm, DeleteAccount, DeletedAccount, StoreAccessGate } from "./ShopAccount";
import { fetchMyStoreAccess, type AccessStatus, type AskResult } from "../lib/store-access";
import {
  cancelOrder,
  chooseShopFarm,
  fetchMyFarmIds,
  fetchMyOrders,
  fetchProfile,
  fetchShop,
  onShelf,
  fetchShopFarmNames,
  shopFarms,
  groupByDate,
  outstanding,
  reserve,
  type CustomerOrder,
  type CustomerProfile,
  type ShopProduct,
} from "../lib/customer";
import {
  cancelSchedule,
  capacityFromStock,
  createSchedule,
  fetchMySchedules,
  fetchScheduleCapacity,
  fulfilPickup,
  isHeld,
  nextPickup,
  setOwnJars,
  skipWeek,
  untilLabel,
  WEEKDAYS,
  type DayCapacity,
  type Schedule,
  type Weekday,
} from "../lib/schedules";
import { amountDue, completePickup, notifyOrderPlaced, validateCollection } from "../lib/orders";
import {
  cleanPayLink,
  fetchShopPaymentMethods,
  methodCodes,
  methodsFor,
  payBrand,
  payLinkText,
  type PaymentMethodOption,
} from "../lib/payment-methods";
import { maxOffer, quantityLabel, quantityOptions, stepFor } from "../lib/quantities";
import { fetchMyJars, jarRule, jarsFor, jarWords } from "../lib/jars";
import { GRAZERBOOK_URL, storeBuildFarm } from "../lib/store-sites";
import "./customer-store.css";
import { todayLocal } from "../lib/local-time";
import { qrPath, venmoNote, venmoPayLinks, venmoUser } from "../lib/venmo";
import { formatPhone } from "../lib/phone";

type Fetch =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      products: ShopProduct[];
      /** Farm names for the products above, by business id. */
      farmNames: Map<number, string>;
      orders: CustomerOrder[];
      schedules: Schedule[];
      profile: CustomerProfile | null;
      methods: PaymentMethodOption[];
      /** How many of each farm's jars this customer has, by business id. A
       * farm is here only once a jar of theirs has gone home with them. */
      jars: Map<number, number>;
      /** The farms this person works on. A customer works on none. */
      myFarms: Set<number>;
      /** Where they stand with each farm they've asked to shop at (082).
       * Null when it couldn't be read: the shop then shows, and the database
       * still refuses an order the farm hasn't approved. */
      access: Map<number, AccessStatus> | null;
    };

/** Which thing on the Pickup tab is being handed over right now. Orders and
 * standing orders share the panel but not their id space, so the kind is
 * part of the key. */
type Collecting = { kind: "order" | "schedule"; id: number } | null;

const price = (n: number | null, unit: string) => (n === null ? `— per ${unit}` : `$${Number(n).toFixed(2)} per ${unit}`);

const money = (n: number | null) => (n === null ? "—" : `$${n.toFixed(2)}`);

/** Stable identity so the quantity dropdown isn't handed a fresh array on
 * every render. */
const EMPTY_QUANTITIES: number[] = [];

/**
 * A history heading: "Wednesday 24 June" this year, "24 June 2025" before
 * that. Parsed as local midday so the label can't slip a day on a timezone
 * that's behind UTC.
 */
const dayLabel = (isoDay: string): string => {
  const d = new Date(`${isoDay}T12:00:00`);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, {
    weekday: sameYear ? "long" : undefined,
    day: "numeric",
    month: "long",
    year: sameYear ? undefined : "numeric",
  });
};

/** "Cash, Venmo or Check" — the payment list read as a sentence rather than
 * as a comma-separated dump. */
const orList = (items: string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;

export default function CustomerStore() {
  const { session, loading: authLoading } = useAuth();
  const userId = session?.user.id ?? null;

  const [result, setResult] = useState<Fetch>({ state: "loading" });
  const [qty, setQty] = useState<Record<number, string>>({});
  // What was just reserved, said under that product's Reserve button. The
  // notice at the top of the page is off the screen on a phone, scrolled
  // down to the product: with nothing to see, a second tap reserved again
  // (Joe's order, twice, 1.8 seconds apart). Cleared when they pick again.
  const [reservedHere, setReservedHere] = useState<{ productId: number; text: string } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNoticeOnly] = useState<string | null>(null);
  // A thank-you once a pickup is confirmed — what they took and paid, said
  // warmly rather than as a receipt. Any later message replaces it, so it
  // never sits above something newer.
  const [thanks, setThanks] = useState<string | null>(null);
  const setNotice = (message: string | null) => {
    setThanks(null);
    setNoticeOnly(message);
  };
  const [actionError, setActionError] = useState<string | null>(null);
  // Which product's "every week" panel is open, and what it's set to.
  const [subscribing, setSubscribing] = useState<number | null>(null);
  const [subDay, setSubDay] = useState<string>("Thursday");
  const [subQty, setSubQty] = useState("");
  const [subOwnJars, setSubOwnJars] = useState(false);
  // What the farm expects to have free on each weekday, for the product
  // whose panel is open. Fetched per product rather than for all of them:
  // most visits never open the panel at all.
  const [capacity, setCapacity] = useState<DayCapacity[] | null>(null);
  const [capacityLoading, setCapacityLoading] = useState(false);
  const [tab, setTab] = useState<CustomerTab>("Store");
  // Changing their name and phone, on the Account tab.
  const [editingAccount, setEditingAccount] = useState(false);
  const [accountSaved, setAccountSaved] = useState(false);
  // Confirming a collection: what's being handed over, how much of it, and
  // how it was paid for.
  const [collecting, setCollecting] = useState<Collecting>(null);
  const [collectQty, setCollectQty] = useState("");
  const [collectMethod, setCollectMethod] = useState("");
  // Which farm's shelves are showing. One at a time: an owner of three farms
  // sees all three farms' products, and in one list nothing said whose was
  // whose. Remembered per person, so the shop opens where it was left.
  const workspace = useOptionalWorkspace();
  const farmKey = userId ? `suchomski.shopFarm.${userId}` : null;
  const [farmChoice, setFarmChoice] = useState<number | null>(null);
  const remembered = (() => {
    if (farmChoice !== null || !farmKey) return farmChoice;
    try {
      const v = localStorage.getItem(farmKey);
      return v === null ? null : Number(v);
    } catch {
      return null;
    }
  })();
  const pickFarm = (id: number) => {
    setFarmChoice(id);
    setSubscribing(null);
    setCollecting(null);
    setNotice(null);
    setActionError(null);
    try {
      if (farmKey) localStorage.setItem(farmKey, String(id));
    } catch {
      /* a private window: the choice lasts until the page is closed */
    }
  };

  const load = useCallback(async () => {
    if (!userId) return;
    const [everyProduct, everyOrder, schedules, profile, methods, jars, myFarms, access] = await Promise.all([
      fetchShop(),
      fetchMyOrders(userId),
      fetchMySchedules(userId),
      // The account tab needs a name to show. A missing profile is not an
      // error — the row is created by a trigger and may lag a fresh signup.
      fetchProfile(userId).catch(() => null),
      fetchShopPaymentMethods(),
      // The jar count is a courtesy line; the shop still sells without it.
      fetchMyJars(userId).catch(() => new Map<number, number>()),
      fetchMyFarmIds(userId),
      fetchMyStoreAccess(userId).catch(() => null),
    ]);
    // On a farm's own site (lib/store-sites), that farm and nothing else: its
    // shelves, and a customer's history with it. Another farm with a store on
    // Grazerbook never shows there. (Weekly pickups need no filter: the page
    // already shows only the farm being shopped's.)
    const products =
      storeBuildFarm === null ? everyProduct : everyProduct.filter((p) => p.business_id === storeBuildFarm);
    const ours = new Set(products.map((p) => p.id));
    const orders = storeBuildFarm === null ? everyOrder : everyOrder.filter((o) => ours.has(o.product_id));
    const farmNames = await fetchShopFarmNames([...new Set(products.map((p) => p.business_id))]);
    setResult({ state: "ok", products, farmNames, orders, schedules, profile, methods, jars, myFarms, access });
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    load().catch(
      (err) => !cancelled && setResult({ state: "error", message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [userId, load]);

  if (authLoading) {
    return (
      <CustomerShell>
        <p style={{ padding: 24, fontSize: 14, color: "var(--ink-muted)" }}>Loading…</p>
      </CustomerShell>
    );
  }

  // The storefront needs to know who's collecting, so it asks before showing
  // anything rather than letting someone fill a basket and hit a wall.
  if (!session) return <CustomerAuth />;

  /**
   * Opening the "every week" panel. The capacity read is what fills the
   * quantity dropdown, so the panel opens in a "Checking…" state rather than
   * with a list it would have to replace a moment later.
   */
  const openSubscribe = async (product: ShopProduct) => {
    setSubscribing(product.id);
    setSubQty("");
    setSubOwnJars(false);
    setActionError(null);
    setCapacity(null);
    setCapacityLoading(true);
    const onShelf = capacityFromStock(product.available, todayLocal());
    try {
      const rows = await fetchScheduleCapacity(product.id);
      setCapacity(rows ?? onShelf);
    } catch (err) {
      // Not fatal: without the forecast the panel still works off what's on
      // the shelf, which is the number the shop is already showing.
      setCapacity(onShelf);
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setCapacityLoading(false);
    }
  };

  /** Changing the day changes the ceiling, so a quantity the new day can't
   * cover has to go rather than sit there looking chosen. */
  const changeSubDay = (day: string) => {
    setSubDay(day);
    const cap = capacity?.find((d) => d.weekday === day)?.available ?? 0;
    if (subQty !== "" && Number(subQty) > cap) setSubQty("");
  };

  const handleSubscribe = async (product: ShopProduct) => {
    if (!userId) return;
    const quantity = Number(subQty);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setActionError("How much do you want every week?");
      return;
    }
    setBusyId(product.id);
    setActionError(null);
    try {
      await createSchedule({
        // business_id comes off the product, matching how the database
        // scopes a one-off order.
        businessId: product.business_id,
        customerId: userId,
        productId: product.id,
        quantity,
        day: subDay as Weekday,
        startDate: null,
        ownJars: product.jars_per_unit != null && subOwnJars,
      });
      await load();
      setSubscribing(null);
      setSubQty("");
      setNotice(
        `Every ${subDay}: ${quantity} ${product.unit} of ${product.name.toLowerCase()}` +
          (product.jars_per_unit != null && subOwnJars ? ", in your own jars." : "."),
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleSkip = async (schedule: Schedule, date: string) => {
    setBusyId(schedule.id);
    setActionError(null);
    try {
      await skipWeek(schedule, date);
      await load();
      setNotice(`Skipped ${date}. The week after is unchanged.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleStopSchedule = async (schedule: Schedule) => {
    setBusyId(schedule.id);
    setActionError(null);
    try {
      await cancelSchedule(schedule.id);
      await load();
      setNotice("Weekly pickup stopped.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  /** Whose jars a weekly pickup goes home in, changed after it was started. */
  const handleOwnJars = async (schedule: Schedule, own: boolean) => {
    setBusyId(schedule.id);
    setActionError(null);
    try {
      await setOwnJars(schedule.id, own);
      await load();
      setNotice(
        own
          ? "Noted — from your next pickup this goes home in your own jars."
          : "Noted — from your next pickup this goes home in our jars.",
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  /** What the Reserve pick list offers: a step at a time (half gallons for
   *  milk, dozens for eggs), up to what's left on the shelf. */
  const reserveOptions = (product: ShopProduct) => quantityOptions(stepFor(product), product.available);

  const handleReserve = async (product: ShopProduct) => {
    if (!userId) return;
    // Only a quantity off the list: nothing picked reserves nothing, rather
    // than the 1 an empty box used to mean.
    const quantity = Number(qty[product.id]);
    if (!reserveOptions(product).includes(quantity)) return;

    setBusyId(product.id);
    setActionError(null);
    setNotice(null);
    setReservedHere(null);
    try {
      const orderId = await reserve({ productId: product.id, quantity });
      // The farm hears about it and they get a confirmation. Not awaited:
      // the order is placed whether or not the email goes.
      void notifyOrderPlaced(orderId);
      setQty((q) => ({ ...q, [product.id]: "" }));
      await load();
      setNotice(`Reserved ${quantity} ${product.unit} of ${product.name}. A confirmation is on its way to your email.`);
      setReservedHere({
        productId: product.id,
        text: `Reserved ${quantity} ${product.unit}. It's on your Pickup tab, and a confirmation is on its way to your email.`,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (order: CustomerOrder) => {
    setBusyId(order.id);
    setActionError(null);
    setNotice(null);
    try {
      await cancelOrder(order.id);
      await load();
      setNotice("Reservation cancelled.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  // Every product the shop can see, across farms — kept whole so an order
  // from another farm still has a name in the history.
  const products = result.state === "ok" ? result.products : [];
  const farms = shopFarms(products, result.state === "ok" ? result.farmNames : new Map());
  const farmId = chooseShopFarm(farms, remembered, workspace?.business?.id ?? null);
  const farmName = farms.find((f) => f.id === farmId)?.name ?? null;
  // The farm's own people get a way back to Grazerbook in the header;
  // customers never see it. On the farm's own site that's grazerbook.com;
  // inside Grazerbook it's the home page.
  const worksHere = result.state === "ok" && farmId !== null && result.myFarms.has(farmId);
  const backToGrazerbook = worksHere
    ? { href: storeBuildFarm === null ? "#/" : GRAZERBOOK_URL, label: "Grazerbook →" }
    : undefined;
  const onThisFarm = (productId: number) =>
    products.find((p) => p.id === productId)?.business_id === farmId;
  // What the Store and Pickup tabs show: this farm only.
  const shelf = products.filter((p) => p.business_id === farmId);
  // What's offered: the shelf less anything the farm hides while it's out.
  // The shelf itself still answers other questions — which product goes in
  // jars, what an open order was for — whether or not it's for sale today.
  const forSale = shelf.filter(onShelf);
  const methods = result.state === "ok" ? result.methods : [];
  const methodsHereFarm = methodsFor(methods, farmId);
  const orders = result.state === "ok" ? result.orders : [];
  const open = orders.filter((o) => !o.cancelled_date && !o.picked_up_date && onThisFarm(o.product_id));
  const schedules = result.state === "ok" ? result.schedules : [];
  const activeSchedules = schedules.filter((s) => s.cancelled_at === null && onThisFarm(s.product_id));
  const today = todayLocal();
  const past = orders.filter((o) => o.cancelled_date || o.picked_up_date);
  const profile = result.state === "ok" ? result.profile : null;
  const profileName =
    `${profile?.first_name ?? ""} ${profile?.last_name ?? ""}`.trim() ||
    profile?.email ||
    session?.user.email ||
    "Your account";
  const collected = orders.filter((o) => o.picked_up_date);
  const spent = Math.round(collected.reduce((sum, o) => sum + Number(o.total_cost ?? 0), 0) * 100) / 100;

  // The weekly-pickup panel. Until the capacity read lands there are still
  // seven days to name — with no numbers against them, rather than numbers
  // that are about to be replaced.
  const capacityDays: DayCapacity[] =
    capacity ?? WEEKDAYS.map((weekday) => ({ weekday, pickupDate: "", available: 0 }));
  const subProduct = products.find((p) => p.id === subscribing) ?? null;
  const subCap = capacityDays.find((d) => d.weekday === subDay)?.available ?? 0;
  const subOptions =
    subProduct && !capacityLoading ? quantityOptions(stepFor(subProduct), subCap) : EMPTY_QUANTITIES;

  /**
   * Whose shop this product is. The methods offered at collection are that
   * business's — one farm takes Zelle, the next takes cash at the gate, and
   * the two pickup functions refuse a method the seller does not offer.
   */
  const productBusiness = (id: number) => products.find((p) => p.id === id)?.business_id ?? null;
  const methodsHere = (productId: number) => methodsFor(methods, productBusiness(productId));

  // This farm's jars. Undefined until one has gone home with them, so someone
  // who only buys eggs is never told about jars.
  const jarsHere = result.state === "ok" && farmId !== null ? result.jars.get(farmId) : undefined;
  const jarred = shelf.find((p) => p.jars_per_unit != null) ?? null;
  const jarsPerUnit = (id: number) => products.find((p) => p.id === id)?.jars_per_unit ?? null;

  const productName = (id: number) => products.find((p) => p.id === id)?.name ?? "Item";
  const productUnit = (id: number) => products.find((p) => p.id === id)?.unit ?? "";
  const productPrice = (id: number) => products.find((p) => p.id === id)?.price ?? null;

  const startCollect = (target: NonNullable<Collecting>, quantity: number) => {
    setCollecting(target);
    // Pre-filled with the whole thing — taking less is the correction, not
    // the normal case.
    setCollectQty(String(quantity));
    // The method deliberately isn't. A default here is a default answer to
    // "how did you pay", and the books would carry it as though someone had
    // said so.
    setCollectMethod("");
    setActionError(null);
    setNotice(null);
  };

  const collectProblem = (ordered: number, productId: number) =>
    validateCollection({
      ordered,
      quantity: collectQty,
      paymentMethod: collectMethod,
      allowed: methodCodes(methodsHere(productId)),
    });

  /**
   * Hand-over, from the customer's side. The two paths write the same row in
   * the end — complete_scheduled_pickup creates a completed order — so the
   * form and its rules are shared and only the call differs.
   */
  const handleCollect = async (input: {
    target: NonNullable<Collecting>;
    productId: number;
    ordered: number;
  }) => {
    if (collectProblem(input.ordered, input.productId)) return;
    const quantity = Number(collectQty);
    const paid = amountDue(productPrice(input.productId), quantity);

    setBusyId(input.target.id);
    setActionError(null);
    try {
      if (input.target.kind === "order") {
        await completePickup({
          orderId: input.target.id,
          finalQuantity: quantity,
          paymentMethod: collectMethod,
          amountPaid: paid,
        });
      } else {
        await fulfilPickup({
          scheduleId: input.target.id,
          quantity,
          paymentMethod: collectMethod,
          amountPaid: paid,
        });
      }
      await load();
      setCollecting(null);
      setNotice(null);
      setThanks(
        `${quantity} ${productUnit(input.productId)} of ${productName(input.productId).toLowerCase()}${
          paid === null ? "" : ` — ${money(paid)} by ${collectMethod.toLowerCase()}`
        }.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  // A deleted account (080) signs in to this and nothing else: what happened,
  // and the way back. Also where they land straight after deleting.
  if (profile?.deleted_at) {
    return (
      <CustomerShell farmName={farmName}>
        <DeletedAccount deletedAt={profile.deleted_at} onRestored={load} onSignOut={() => void signOut()} />
      </CustomerShell>
    );
  }

  // A new account waits for the farm to approve it (082). The farm's own
  // people never do.
  const accessHere: AccessStatus | undefined =
    result.state !== "ok" || farmId === null || worksHere || result.access === null
      ? "approved"
      : result.access.get(farmId);
  if (result.state === "ok" && farmId !== null && accessHere !== "approved" && userId) {
    const noteAsked = (asked: AskResult) =>
      setResult((r) =>
        r.state === "ok"
          ? { ...r, access: new Map(r.access ?? []).set(farmId, asked === "member" ? "approved" : asked) }
          : r,
      );
    return (
      <CustomerShell farmName={farmName}>
        <StoreAccessGate
          farmId={farmId}
          farmName={farmName}
          status={accessHere}
          userId={userId}
          email={session.user.email ?? null}
          profile={profile}
          farmPicker={
            farms.length > 1 ? (
              <label className="shop-farm" style={{ marginBottom: 16 }}>
                <span className="eyebrow">Shopping at</span>
                <select value={farmId} onChange={(e) => pickFarm(Number(e.target.value))} aria-label="Farm">
                  {farms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : undefined
          }
          onAsked={noteAsked}
          onCheckAgain={load}
          onProfileSaved={load}
          onSignOut={() => void signOut()}
        />
      </CustomerShell>
    );
  }

  return (
    <CustomerShell
      farmName={farmName}
      headerLink={backToGrazerbook}
      activeTab={tab}
      onTabChange={setTab}
      counts={{ Pickup: open.length + activeSchedules.length }}
    >
      {tab === "Store" && (
        <>
      <div className="shop-hero">
        <div className="eyebrow">
          {new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
        </div>
        <div className="serif shop-hero__title">Fresh today</div>
        {farms.length > 1 ? (
          <label className="shop-farm">
            <span className="eyebrow">Shopping at</span>
            <select
              value={farmId ?? ""}
              onChange={(e) => pickFarm(Number(e.target.value))}
              aria-label="Farm"
            >
              {farms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {/* The methods come off the table rather than being written into the
            sentence, so adding one doesn't leave this line lying — and they
            are this farm's, since each farm takes its own. */}
        <p className="shop-hero__lede text-wrap-pretty">
          Reserve what you want and pick it up at the farm.
          {methodsHereFarm.length > 0 &&
            ` Pay by ${orList([...new Set(methodsHereFarm.map((m) => m.label))])} when you collect.`}
        </p>
      </div>

      {result.state === "loading" && (
        <p style={{ padding: 24, fontSize: 14, color: "var(--ink-muted)" }}>Loading the store…</p>
      )}
      {result.state === "error" && (
        <div style={{ padding: 16 }}>
          <p style={{ fontSize: 14, color: "var(--red)" }}>Couldn't load the store: {result.message}</p>
        </div>
      )}

      {(notice || actionError) && (
        <div style={{ padding: "16px 16px 0" }}>
          {notice && <p style={{ fontSize: 13, color: "var(--herd-green)" }}>{notice}</p>}
          {actionError && (
            <>
              <p style={{ fontSize: 13, color: "var(--red)" }}>{actionError}</p>
            </>
          )}
        </div>
      )}

      {result.state === "ok" &&
        forSale.map((p) => {
          const soldOut = p.available <= 0;
          return (
            <div className={`shop-product ${soldOut ? "shop-product--muted" : ""}`} key={p.id}>
              <div className="shop-product__top">
                <div>
                  <div className="serif shop-product__name" style={soldOut ? { color: "var(--ink-muted)" } : undefined}>
                    {p.name}
                  </div>
                  <div className="mono shop-product__price">{price(p.price, p.unit)}</div>
                </div>
                {soldOut ? (
                  <Pill variant="outline">Sold out</Pill>
                ) : (
                  <div className="mono shop-product__qty">
                    <div className="shop-product__qty-num">{p.available}</div>
                    <div className="shop-product__qty-label">{p.unit} left</div>
                  </div>
                )}
              </div>

              {soldOut ? (
                <p style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 12 }}>
                  Nothing on hand right now — check back after the next batch.
                </p>
              ) : reserveOptions(p).length === 0 ? (
                // Some on hand, but less than one step — a third of a gallon
                // can't be reserved by the half gallon.
                <p style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 12 }}>
                  {`Less than ${quantityLabel(stepFor(p), p.unit)} left — check back after the next batch.`}
                </p>
              ) : (
                <div className="shop-product__actions">
                  {/* A pick list rather than a number box: milk goes by the
                      half gallon, and it can't offer more than is left. */}
                  <select
                    className="shop-qty-field"
                    value={qty[p.id] ?? ""}
                    onChange={(e) => {
                      setQty((q) => ({ ...q, [p.id]: e.target.value }));
                      if (reservedHere?.productId === p.id) setReservedHere(null);
                    }}
                    aria-label={`Quantity of ${p.name}`}
                  >
                    <option value="">Qty</option>
                    {reserveOptions(p).map((n) => (
                      <option key={n} value={String(n)}>
                        {quantityLabel(n, p.unit)}
                      </option>
                    ))}
                  </select>
                  <button
                    className="shop-reserve-btn"
                    onClick={() => void handleReserve(p)}
                    disabled={busyId === p.id || !reserveOptions(p).includes(Number(qty[p.id]))}
                  >
                    {busyId === p.id ? "Reserving…" : "Reserve"}
                  </button>
                </div>
              )}
              {reservedHere?.productId === p.id && (
                <p className="shop-reserved" role="status">
                  <span aria-hidden="true">✓ </span>
                  {reservedHere.text}
                </p>
              )}

              {/* Every week, rather than once. Offered even when the shelf is
                  empty today: a standing order is a commitment to future
                  weeks, and the weeks you most want to lock in are the ones
                  where stock is tight. */}
              {subscribing === p.id ? (
                <div className="shop-subscribe">
                  <div className="shop-subscribe__row">
                    {/* Day first now: it decides what the quantity list can
                        offer, so choosing it second would mean picking an
                        amount and then watching it change. */}
                    <select
                      className="shop-qty-field"
                      value={subDay}
                      onChange={(e) => changeSubDay(e.target.value)}
                      aria-label="Pickup day"
                    >
                      {capacityDays.map((d) => {
                        // The most that day could actually be signed up for,
                        // not its raw forecast — otherwise a day showing
                        // "0.3 gallon expected" would offer no quantities.
                        const most = capacityLoading ? null : maxOffer(stepFor(p), d.available);
                        return (
                          <option key={d.weekday} value={d.weekday}>
                            {d.weekday}s
                            {most !== null && ` — ${most > 0 ? `${most} ${p.unit}` : "none"} expected`}
                          </option>
                        );
                      })}
                    </select>
                    <select
                      className="shop-qty-field"
                      value={subQty}
                      onChange={(e) => setSubQty(e.target.value)}
                      disabled={subOptions.length === 0}
                      aria-label={`Weekly quantity of ${p.name}`}
                    >
                      <option value="">
                        {capacityLoading
                          ? "Checking…"
                          : subOptions.length === 0
                            ? `No ${p.name.toLowerCase()} that day`
                            : "How much?"}
                      </option>
                      {subOptions.map((q) => (
                        <option key={q} value={String(q)}>
                          {quantityLabel(q, p.unit)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {p.jars_per_unit != null && (
                    <label className="shop-own-jars">
                      <input
                        type="checkbox"
                        checked={subOwnJars}
                        onChange={(e) => setSubOwnJars(e.target.checked)}
                      />
                      <span>I'll bring my own jars</span>
                    </label>
                  )}
                  <div className="shop-subscribe__row">
                    <button
                      className="shop-reserve-btn"
                      onClick={() => void handleSubscribe(p)}
                      disabled={busyId === p.id || subQty === ""}
                    >
                      {busyId === p.id ? "Starting…" : "Start weekly pickup"}
                    </button>
                    <Button onClick={() => setSubscribing(null)}>Cancel</Button>
                  </div>
                  <p className="shop-subscribe__note">
                    Inventory fluctuates, if we don't have the quantity you're hoping for, try another day or ask us
                    for help!
                  </p>
                  <p className="shop-subscribe__note">
                    Same pickup every week until you stop it. You can skip any week.
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  className="shop-subscribe-link"
                  onClick={() => void openSubscribe(p)}
                >
                  or get it every week →
                </button>
              )}
            </div>
          );
        })}

      {result.state === "ok" && forSale.length === 0 && (
        <p style={{ padding: 24, fontSize: 14, color: "var(--ink-muted)" }}>Nothing in the store just now.</p>
      )}
        </>
      )}

      {tab === "Pickup" && (
        <>
      {thanks && (
        <div className="shop-thanks" role="status">
          <div className="serif shop-thanks__title">
            Thank you{profile?.first_name ? `, ${profile.first_name}` : ""}!
          </div>
          <p className="shop-thanks__body">
            We're grateful you buy from our farm. Enjoy it.
          </p>
          <div className="shop-thanks__detail mono">{thanks}</div>
        </div>
      )}
      {(notice || actionError) && (
        <div style={{ padding: "16px 16px 0" }}>
          {notice && <p style={{ fontSize: 13, color: "var(--herd-green)" }}>{notice}</p>}
          {actionError && <p style={{ fontSize: 13, color: "var(--red)" }}>{actionError}</p>}
        </div>
      )}

      {/* How many of the farm's jars are with them. Read-only: the count is
          the farm's record of where its jars are, so only the farm changes
          it. The rule behind the number is one tap away rather than on the
          page. */}
      {jarsHere !== undefined && (
        <div className="shop-jars" role="group" aria-label="Our jars">
          <span className="serif shop-product__name">
            {jarsHere > 0 ? `You have ${jarWords(jarsHere)} of ours` : "You have none of our jars"}
          </span>
          <InfoTip label="About our jars">
            {jarred && jarred.jars_per_unit != null
              ? `We count ${jarRule(jarred.jars_per_unit, jarred.unit)} of ${jarred.name.toLowerCase()} you take home in our jars.`
              : "We count the jars you take home."}{" "}
            Please bring them back on your next visit — we take them off your count once they're back at the farm.
          </InfoTip>
        </div>
      )}

      {open.length === 0 && activeSchedules.length === 0 && (
        <div className="shop-empty">
          <div className="serif" style={{ fontSize: 21, marginBottom: 6 }}>
            Nothing waiting
          </div>
          <p className="text-wrap-pretty">
            Anything you reserve, and any weekly pickup you start, shows up here.
          </p>
        </div>
      )}

      {activeSchedules.length > 0 && (
        <>
          <div className="shop-pickups-title serif">Every week</div>
          {activeSchedules.map((sch) => {
            const next = nextPickup(sch, today);
            // Collectable once the stock is being held for it — the same
            // three-day window the shop stops selling it in, so what's on the
            // shelf and what this offers can't disagree.
            const due = isHeld(sch, today);
            const isCollecting = collecting?.kind === "schedule" && collecting.id === sch.id;
            return (
              <div className="shop-pickup" key={`sched-${sch.id}`}>
                <div className="shop-product__top">
                  <div>
                    <div className="serif shop-product__name">
                      {sch.quantity} {productUnit(sch.product_id)} {productName(sch.product_id).toLowerCase()}
                    </div>
                    <div className="mono shop-product__price">
                      Every {sch.day} · next {next ?? "—"} ({untilLabel(next, today)})
                    </div>
                  </div>
                  <Pill variant="outline-green">weekly</Pill>
                </div>
                {isCollecting ? (
                  <CollectForm
                    farmName={farmName}
                    name={productName(sch.product_id)}
                    unit={productUnit(sch.product_id)}
                    ordered={sch.quantity}
                    jarsPerUnit={jarsPerUnit(sch.product_id)}
                    ownJars={sch.own_jars}
                    price={productPrice(sch.product_id)}
                    methods={methodsHere(sch.product_id)}
                    quantity={collectQty}
                    onQuantity={setCollectQty}
                    method={collectMethod}
                    onMethod={setCollectMethod}
                    problem={collectProblem(sch.quantity, sch.product_id)}
                    busy={busyId === sch.id}
                    onConfirm={() =>
                      void handleCollect({
                        target: { kind: "schedule", id: sch.id },
                        productId: sch.product_id,
                        ordered: sch.quantity,
                      })
                    }
                    onCancel={() => setCollecting(null)}
                  />
                ) : (
                  <>
                    {due && (
                      <div className="shop-product__actions">
                        <button
                          className="shop-reserve-btn"
                          onClick={() => startCollect({ kind: "schedule", id: sch.id }, sch.quantity)}
                        >
                          I've picked this up
                        </button>
                      </div>
                    )}
                    <div className="shop-product__actions">
                      <Button
                        onClick={() => next && void handleSkip(sch, next)}
                        disabled={busyId === sch.id || !next}
                        style={{ flex: 1 }}
                      >
                        Skip {next ? next.slice(5) : "next"}
                      </Button>
                      <Button
                        onClick={() => void handleStopSchedule(sch)}
                        disabled={busyId === sch.id}
                        style={{ flex: 1 }}
                      >
                        Stop
                      </Button>
                    </div>
                    {jarsPerUnit(sch.product_id) !== null && (
                      <label className="shop-own-jars">
                        <input
                          type="checkbox"
                          checked={sch.own_jars}
                          disabled={busyId === sch.id}
                          onChange={(e) => void handleOwnJars(sch, e.target.checked)}
                          aria-label={`I bring my own jars for the ${sch.day} ${productName(sch.product_id).toLowerCase()}`}
                        />
                        <span>I bring my own jars</span>
                      </label>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </>
      )}

      <div className="shop-pickups-title serif">Your pickups</div>
      {open.length === 0 && (
        <p style={{ padding: "0 16px 16px", fontSize: 14, color: "var(--ink-muted)" }}>
          Nothing reserved yet.
        </p>
      )}
      {open.map((o) => {
        const isCollecting = collecting?.kind === "order" && collecting.id === o.id;
        return (
          <div className="shop-pickup" key={o.id}>
            <div className="shop-product__top">
              <div>
                <div className="serif shop-product__name">
                  {o.quantity} {productUnit(o.product_id)} {productName(o.product_id).toLowerCase()}
                </div>
                <div className="mono shop-product__price">
                  {o.reserved_date ? `Reserved ${new Date(o.reserved_date).toLocaleDateString()}` : o.status} · pay at
                  pickup
                </div>
              </div>
              <div className="mono" style={{ fontSize: 15, fontWeight: 500, flex: "none" }}>
                {money(o.total_cost === null ? amountDue(productPrice(o.product_id), o.quantity) : Number(o.total_cost))}
              </div>
            </div>
            {isCollecting ? (
              <CollectForm
                farmName={farmName}
                name={productName(o.product_id)}
                unit={productUnit(o.product_id)}
                ordered={o.quantity}
                jarsPerUnit={jarsPerUnit(o.product_id)}
                price={productPrice(o.product_id)}
                methods={methodsHere(o.product_id)}
                quantity={collectQty}
                onQuantity={setCollectQty}
                method={collectMethod}
                onMethod={setCollectMethod}
                problem={collectProblem(o.quantity, o.product_id)}
                busy={busyId === o.id}
                onConfirm={() =>
                  void handleCollect({
                    target: { kind: "order", id: o.id },
                    productId: o.product_id,
                    ordered: o.quantity,
                  })
                }
                onCancel={() => setCollecting(null)}
              />
            ) : (
              <div className="shop-product__actions">
                <button
                  className="shop-reserve-btn"
                  onClick={() => startCollect({ kind: "order", id: o.id }, o.quantity)}
                >
                  I've picked this up
                </button>
                <Button onClick={() => void handleCancel(o)} disabled={busyId === o.id} style={{ flex: 1 }}>
                  {busyId === o.id ? "Cancelling…" : "Cancel"}
                </Button>
              </div>
            )}
          </div>
        );
      })}

        </>
      )}

      {tab === "Account" && (
        <>
      <div className="shop-account">
        {editingAccount && userId ? (
          <AccountDetailsForm
            userId={userId}
            email={session.user.email ?? null}
            profile={profile}
            onSaved={async () => {
              await load();
              setEditingAccount(false);
              setAccountSaved(true);
            }}
            onCancel={() => setEditingAccount(false)}
          />
        ) : (
        <>
        <div className="shop-account__head">
          <div className="serif shop-account__name">{profileName}</div>
          {result.state === "ok" && (
            <button
              type="button"
              className="shop-account__edit"
              onClick={() => {
                setAccountSaved(false);
                setEditingAccount(true);
              }}
            >
              Edit
            </button>
          )}
        </div>
        {accountSaved && (
          <p role="status" style={{ fontSize: 13, color: "var(--herd-green)", margin: "0 0 8px" }}>
            Your details are saved.
          </p>
        )}
        <div className="shop-account__rows">
          {profile?.email && (
            <div className="shop-account__row">
              <span className="eyebrow">Email</span>
              <span>{profile.email}</span>
            </div>
          )}
          {profile?.phone && (
            <div className="shop-account__row">
              <span className="eyebrow">Phone</span>
              <span>{formatPhone(profile.phone)}</span>
            </div>
          )}
          {jarsHere !== undefined && (
            <div className="shop-account__row">
              <span className="eyebrow">Our jars</span>
              <span>{jarsHere > 0 ? `${jarWords(jarsHere)} with you` : "none with you"}</span>
            </div>
          )}
          <div className="shop-account__row">
            <span className="eyebrow">Collected</span>
            <span>
              {collected.length} order{collected.length === 1 ? "" : "s"}
              {spent > 0 && ` · $${spent.toFixed(2)}`}
            </span>
          </div>
        </div>
        </>
        )}
      </div>

      {past.length > 0 && (
        <>
          <div className="shop-pickups-title serif" style={{ fontSize: 21 }}>
            History
          </div>
          {groupByDate(past).map((day) => (
            <div className="shop-history__day" key={day.date}>
              {/* The date moves up here, so the rows underneath stop
                  repeating it and can say the thing that differs between
                  them instead. */}
              <div className="shop-history__heading">
                <span className="eyebrow">{dayLabel(day.date)}</span>
                {day.total !== null && <span className="mono shop-history__day-total">{money(day.total)}</span>}
              </div>

              {day.orders.map((o) => {
                const gap = outstanding(o);
                return (
                  <div className="shop-pickup" key={o.id}>
                    <div className="shop-product__top">
                      <div>
                        <div className="serif shop-product__name" style={{ color: "var(--ink-muted)" }}>
                          {o.quantity} {productUnit(o.product_id)} {productName(o.product_id).toLowerCase()}
                        </div>
                        <div className="mono shop-product__price">
                          {o.cancelled_date ? "Cancelled" : (o.payment_method ?? "Collected")}
                        </div>
                      </div>
                      {/* Only on a collected order. A cancellation cost
                          nothing, and an unpriced one shows a dash rather
                          than $0.00 — four of the completed orders on this
                          farm have no price at all, and calling those free
                          would be a claim. */}
                      {o.picked_up_date && (
                        <div className="mono shop-history__cost">
                          {money(o.total_cost === null ? null : Number(o.total_cost))}
                          {gap !== null && gap !== 0 && (
                            <div className="shop-history__gap">
                              {gap > 0 ? `$${gap.toFixed(2)} still owed` : `$${Math.abs(gap).toFixed(2)} over`}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </>
      )}

      <div className="shop-note">
        <button
          onClick={() => void signOut()}
          style={{
            background: "none",
            border: "none",
            color: "var(--herd-green)",
            fontSize: 13,
            padding: 0,
          }}
        >
          Sign out
        </button>
        {/* Not for the farm's own people: their account is the farm's too,
            and the database refuses it anyway. Nor for a login with no
            profile row, which has nothing to mark. */}
        {result.state === "ok" && result.myFarms.size === 0 && profile && (
          <DeleteAccount jars={jarsHere ?? 0} onDeleted={load} />
        )}
      </div>
        </>
      )}
    </CustomerShell>
  );
}

/**
 * Confirming a hand-over: what it was, how much of it, and how it was paid
 * for. Shared by a one-off reservation and a week of a standing order,
 * because from the database's side they finish as the same completed order.
 *
 * The product is shown, not chosen — a customer confirms what they came for
 * rather than picking from a list, and the amount follows from the price
 * rather than being typed, so the two things they can actually get wrong are
 * the quantity and the payment method.
 */
function CollectForm({
  name,
  unit,
  ordered,
  jarsPerUnit = null,
  ownJars = false,
  price,
  methods,
  quantity,
  onQuantity,
  method,
  onMethod,
  problem,
  busy,
  onConfirm,
  onCancel,
  farmName = null,
}: {
  /** Whose pickup this is, for the note on a Venmo payment. */
  farmName?: string | null;
  name: string;
  unit: string;
  ordered: number;
  /** Set when this goes home in jars; null for eggs and the like. */
  jarsPerUnit?: number | null;
  /** A weekly pickup the customer fills their own jars for. */
  ownJars?: boolean;
  price: number | null;
  methods: PaymentMethodOption[];
  quantity: string;
  onQuantity: (v: string) => void;
  method: string;
  onMethod: (v: string) => void;
  problem: string | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const typed = Number(quantity);
  const due = Number.isFinite(typed) && typed > 0 ? amountDue(price, typed) : null;
  const short = Number.isFinite(typed) && typed > 0 && typed < ordered;
  const jars = Number.isFinite(typed) ? jarsFor(typed, jarsPerUnit) : null;
  // Where to send the money, when the farm has said for this method. Checked
  // again here although the database only stores https: it becomes a link.
  const chosen = methods.find((m) => m.code === method) ?? null;
  const payLink = chosen?.pay_link ? cleanPayLink(chosen.pay_link).link : null;
  // A Venmo payment with the amount and a note already in it, when the
  // amount is known and the link names a Venmo user.
  const venmoName = payLink && payBrand(payLink) === "venmo" ? venmoUser(payLink) : null;
  const venmo =
    venmoName && due !== null && due > 0
      ? venmoPayLinks(
          venmoName,
          due,
          venmoNote({ product: name, quantity: typed, unit, todayIso: todayLocal(), farm: farmName }),
        )
      : null;

  return (
    <div className="shop-collect">
      <div className="shop-collect__what serif">
        {name}
        <span className="mono shop-collect__ordered"> · {ordered} {unit} due</span>
      </div>

      <div className="shop-subscribe__row">
        <label className="shop-collect__field">
          <span className="eyebrow">Picked up</span>
          <input
            className="shop-qty-field"
            type="number"
            min="0"
            max={ordered}
            step="0.001"
            inputMode="decimal"
            value={quantity}
            onChange={(e) => onQuantity(e.target.value)}
            aria-label={`Quantity of ${name} picked up`}
          />
        </label>
        <label className="shop-collect__field">
          <span className="eyebrow">Paid by</span>
          <select
            className="shop-qty-field"
            value={method}
            onChange={(e) => onMethod(e.target.value)}
            aria-label="How you paid"
          >
            <option value="">Choose…</option>
            {methods.map((m) => (
              <option key={m.code} value={m.code}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Both facts on one line, and not in the message below: that one is
          taken over by whatever is wrong, and "the rest goes back on the
          shelf" is exactly the thing you'd want to still be able to see
          while you fix something else. */}
      <div className="shop-collect__due mono">
        {due === null ? "No price set — the farm will sort this out." : `That's $${due.toFixed(2)}.`}
        {short && ` ${Math.round((ordered - typed) * 1000) / 1000} ${unit} goes back on the shelf.`}
      </div>

      {chosen && payLink && (
        <div className={`shop-paylink${venmo ? " shop-paylink--scan" : ""}`}>
          {payBrand(payLink) === "venmo" ? (
            <>
              <a
                className="shop-paylink__btn shop-paylink__btn--venmo shop-paylink__phone"
                // Said in full: the wordmark is a picture, and text run
                // straight into it reads as "withVenmo".
                aria-label={due === null ? "Pay with Venmo" : `Pay $${due.toFixed(2)} with Venmo`}
                href={venmo?.app ?? payLink}
                target="_blank"
                rel="noopener noreferrer"
              >
                {due === null ? "Pay with" : `Pay $${due.toFixed(2)} with`}
                <VenmoWordmark />
              </a>
              {/* At a computer the shop stays on screen: the customer scans
                  this with their phone. Shown in place of the button only
                  where there's a mouse (see customer-store.css). */}
              {venmo && due !== null && (
                <div className="shop-paylink__desk">
                  <QrCode text={venmo.app} label={`QR code to pay $${due.toFixed(2)} with Venmo`} />
                  <div className="shop-paylink__scan-words">
                    <strong>Scan to pay ${due.toFixed(2)} with Venmo</strong>
                    <span>Point your phone's camera at the code. Venmo opens with the amount and a note filled in.</span>
                    <a href={venmo.web} target="_blank" rel="noopener noreferrer">
                      No phone handy? Pay on venmo.com ↗
                    </a>
                  </div>
                </div>
              )}
            </>
          ) : (
            <a className="shop-paylink__btn" href={payLink} target="_blank" rel="noopener noreferrer">
              {due === null ? `Pay on ${chosen.label}` : `Pay $${due.toFixed(2)} on ${chosen.label}`}
              <span aria-hidden="true" style={{ marginLeft: 6 }}>↗</span>
            </a>
          )}
          <span className="shop-paylink__addr mono">{payLinkText(payLink)}</span>
        </div>
      )}

      {/* What this pickup does to their jar count, said before it happens.
          Nothing for a pickup in their own jars: none of the farm's go out. */}
      {jarsPerUnit !== null && !ownJars && jars !== null && jars > 0 && (
        <div className="shop-collect__due mono">
          {`Goes home in ${jarWords(jars)} of ours. Please bring ${jars === 1 ? "it" : "them"} back.`}
        </div>
      )}

      <div className="shop-subscribe__row">
        <button className="shop-reserve-btn" onClick={onConfirm} disabled={busy || problem !== null}>
          {busy ? "Saving…" : "Confirm pickup"}
        </button>
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>

      <p className="shop-subscribe__note" style={problem ? { color: "var(--red)" } : undefined}>
        {problem ?? "Confirm this once you've actually got it and paid."}
      </p>
    </div>
  );
}

/** A QR code for a phone camera: dark on white whatever the page around it. */
function QrCode({ text, label }: { text: string; label: string }) {
  const { size, d } = qrPath(text);
  return (
    <svg className="shop-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#111" />
    </svg>
  );
}

/**
 * Venmo's wordmark, white, for the Venmo-blue pay button. The path is
 * Venmo's own mark as Simple Icons publishes it (CC0; brand colour #008CFF
 * from venmo.com/about/brand), cropped to the letters. Read out as "Venmo".
 */
function VenmoWordmark() {
  return (
    <svg className="shop-paylink__venmo" viewBox="0 9.6 24 4.95" role="img" aria-label="Venmo" focusable="false">
      <path
        fill="currentColor"
        d="M21.772 13.119c-.267 0-.381-.251-.38-.655 0-.533.121-1.575.712-1.575.267 0 .357.243.357.598 0 .533-.13 1.632-.689 1.632Zm.502-3.377c-1.677 0-2.405 1.285-2.405 2.658 0 1.042.421 1.874 1.693 1.874 1.717 0 2.438-1.406 2.438-2.763 0-1.025-.462-1.769-1.726-1.769Zm-3.833 0c-.558 0-.964.17-1.393.477-.154-.275-.462-.477-.932-.477-.542 0-.947.219-1.247.437l-.04-.364H13.54l-.688 4.354h1.506l.479-3.053c.129-.065.323-.154.518-.154.145 0 .267.049.267.267 0 .056-.016.145-.024.218l-.429 2.722h1.498l.478-3.053c.138-.073.324-.154.51-.154.146 0 .268.049.268.267 0 .056-.017.145-.025.218l-.429 2.722h1.499l.461-2.908c.025-.153.049-.388.049-.549 0-.582-.267-.97-1.037-.97Zm-6.871 0c-.575 0-.98.219-1.287.421l-.017-.348H8.962l-.689 4.354H9.78l.478-3.053c.13-.065.324-.154.518-.154.147 0 .268.049.268.242 0 .081-.024.227-.032.299l-.422 2.666h1.499l.462-2.908c.024-.153.049-.388.049-.549 0-.582-.268-.97-1.03-.97Zm-5.631 1.834c.041-.485.413-.824.697-.824.162 0 .299.097.299.291 0 .404-.713.533-.996.533Zm.843-1.834c-1.604 0-2.382 1.39-2.382 2.698 0 1.01.478 1.817 1.814 1.817.527 0 1.07-.113 1.418-.282l.186-1.26c-.494.25-.874.347-1.271.347-.365 0-.64-.194-.64-.687.826-.008 2.252-.347 2.252-1.453 0-.687-.494-1.18-1.377-1.18Zm-4.239.267c.089.186.146.412.146.743 0 .606-.429 1.494-.777 2.06l-.373-2.989L0 9.969l.705 4.2h1.757c.77-1.01 1.718-2.448 1.718-3.554 0-.347-.073-.622-.235-.889l-1.402.283Z"
      />
    </svg>
  );
}
