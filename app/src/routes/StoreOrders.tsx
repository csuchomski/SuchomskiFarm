import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { OpsShell, PageHeader } from "../components/shell/OpsShell";
import { Pill, Button, StatTile, GridRow, Callout, SaveToast, NoMatches, SortHeader, TableFilter, useTableView } from "../components/ui";
import { fetchStoreData, type ProductWithInventory } from "../lib/store-data";
import {
  cancelOrder,
  completePickup,
  customerName,
  customerShort,
  daysWaiting,
  expectedValue,
  fetchCustomers,
  fetchOrders,
  isOpen,
  reserveFor,
  notifyOrderPlaced,
  totalsOf,
  undoPickup,
  undoPickupWords,
  validatePickup,
  validateReserve,
  type Customer,
  type RealOrder,
} from "../lib/orders";
import { fetchPaymentMethods, methodCodes, type PaymentMethodOption } from "../lib/payment-methods";
import { collectAsWeekly, fetchSchedules, weeklyMatchFor, type Schedule } from "../lib/schedules";
import { useWorkspace } from "../lib/workspace";
import { fetchPeople, type Person } from "../lib/farm-people";
import { OrderDetail } from "./OrderDetail";
import { ShopLink } from "../components/shell/ShopLink";
import "./store-orders.css";
import { todayLocal } from "../lib/local-time";

/**
 * Orders: what's promised, handing it over, and what came in.
 *
 * Every write goes through a database function rather than an update — see
 * lib/orders.ts. Completing a pickup in particular does five things at once
 * (releases the shortfall, consumes batches oldest-first, prices the order,
 * records payment, splits proceeds across the animals that supplied it), and
 * the customer store already calls the same function.
 */

const todayIso = todayLocal;
const money = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      orders: RealOrder[];
      customers: Customer[];
      products: ProductWithInventory[];
      methods: PaymentMethodOption[];
      /** Weekly orders, to tell when a reservation is really this week's
       * pickup of one. */
      schedules: Schedule[];
      /** The farm's members, to name who did what to an order. */
      people: Person[];
    };

const OPEN_COLS = "1fr 130px 96px 110px 150px";
const OPEN_COLS_SM = "1fr 74px 96px";

const DONE_COLS = "100px 1fr 120px 96px 110px 110px";
const DONE_COLS_SM = "84px 1fr 84px";

export default function StoreOrders() {
  const { business, farmId, userId } = useWorkspace();
  const businessId = business?.id ?? null;

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  // Handing an order over.
  const [pickingUp, setPickingUp] = useState<number | null>(null);
  const [finalQuantity, setFinalQuantity] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<string>("Cash");
  const [amountPaid, setAmountPaid] = useState("");
  // Whether this hand-over is the customer's weekly pickup. A reservation
  // from a customer who also has a weekly order for the same thing, due
  // this week, usually is: counted as a one-off, it ignored their own-jars
  // setting and left the week open, holding stock back.
  const [asWeekly, setAsWeekly] = useState(false);

  // Taking a pickup back: which finished order is asking "are you sure",
  // and the one just marked picked up, offered for undo straight away —
  // that is when a wrong row is usually noticed.
  const [undoing, setUndoing] = useState<number | null>(null);
  const [lastCollected, setLastCollected] = useState<number | null>(null);

  // Reserving on someone's behalf.
  const [reserving, setReserving] = useState(false);
  const [resCustomer, setResCustomer] = useState("");
  const [resProduct, setResProduct] = useState("");
  const [resQuantity, setResQuantity] = useState("");

  const refresh = useCallback(async () => {
    if (businessId === null) {
      setLoad({ state: "ok", orders: [], customers: [], products: [], methods: [], schedules: [], people: [] });
      return;
    }
    const [orders, customers, store, methods, schedules, people] = await Promise.all([
      fetchOrders(businessId),
      fetchCustomers(businessId),
      fetchStoreData({ businessId, farmId }),
      fetchPaymentMethods(businessId),
      // Only to recognise a weekly pickup; the page works without it.
      fetchSchedules(businessId).catch(() => [] as Schedule[]),
      // Only to name who did what; an order reads without it.
      fetchPeople(businessId).catch(() => [] as Person[]),
    ]);
    setLoad({ state: "ok", orders, customers, products: store.products, methods, schedules, people });
  }, [businessId, farmId]);

  useEffect(() => {
    let cancelled = false;
    setLoad({ state: "loading" });
    refresh().catch(
      (err) => !cancelled && setLoad({ state: "error", message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const orders = load.state === "ok" ? load.orders : EMPTY_ORDERS;
  const customers = load.state === "ok" ? load.customers : EMPTY_CUSTOMERS;
  const products = load.state === "ok" ? load.products : EMPTY_PRODUCTS;
  const methods = load.state === "ok" ? load.methods : EMPTY_METHODS;
  const schedules = load.state === "ok" ? load.schedules : EMPTY_SCHEDULES;
  const people = load.state === "ok" ? load.people : EMPTY_PEOPLE;

  // One order, opened: its id is in the address (?order=), so a link — the
  // order email's, a bookmark — opens it too.
  const [params, setParams] = useSearchParams();
  const detailId = Number(params.get("order")) || null;
  const detailOrder = detailId === null ? null : (orders.find((o) => o.id === detailId) ?? null);
  const openDetail = (id: number) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set("order", String(id));
      return next;
    });
  const closeDetail = useCallback(
    () =>
      setParams((p) => {
        const next = new URLSearchParams(p);
        next.delete("order");
        return next;
      }),
    [setParams],
  );

  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const open = orders.filter(isOpen);
  const done = orders.filter((o) => !isOpen(o));
  const totals = totalsOf(orders);
  const today = todayIso();

  const who = (o: RealOrder) =>
    `${customerName(customerById.get(o.customer_id))} ${productById.get(o.product_id)?.name ?? ""}`;
  const openView = useTableView(open, [
    { key: "who", value: who },
    { key: "reserved", value: (o) => o.reserved_date },
    { key: "qty", value: (o) => Number(o.quantity) },
    { key: "value", value: (o) => expectedValue(o, productById.get(o.product_id)?.price) },
  ]);
  const doneView = useTableView(done, [
    { key: "when", value: (o) => o.picked_up_date ?? o.cancelled_date ?? o.reserved_date },
    { key: "who", value: who },
    { key: "status", value: (o) => o.status },
    { key: "qty", value: (o) => Number(o.quantity) },
    { key: "total", value: (o) => (o.total_cost === null ? null : Number(o.total_cost)) },
    {
      key: "paid",
      value: (o) => (o.amount_paid === null ? null : Number(o.amount_paid)),
      text: (o) => `${o.amount_paid ?? ""} ${o.payment_method ?? ""}`,
    },
  ]);

  const pickupOrder = open.find((o) => o.id === pickingUp) ?? null;
  const weekly = pickupOrder ? weeklyMatchFor(pickupOrder, schedules, today) : null;
  const pickupProblem = pickupOrder
    ? validatePickup({ order: pickupOrder, finalQuantity, paymentMethod, amountPaid, allowed: methodCodes(methods) })
    : null;

  const resProductRow = products.find((p) => String(p.id) === resProduct);
  const reserveProblem = validateReserve({
    productId: resProduct,
    quantity: resQuantity,
    customerId: resCustomer,
    available: resProductRow?.openToShop ?? 0,
  });

  const startPickup = (o: RealOrder) => {
    setPickingUp(o.id);
    // Pre-filled with the full order, which is what usually happens; the
    // short-pickup case is a correction, not the default.
    setFinalQuantity(String(o.quantity));
    // First on the list rather than the literal "Cash", so a farm that
    // retires it doesn't get a dropdown pre-set to something the database
    // will refuse.
    setPaymentMethod(methods[0]?.code ?? "");
    const price = productById.get(o.product_id)?.price;
    setAmountPaid(price === null || price === undefined ? "" : String(expectedValue(o, price) ?? ""));
    // Ticked to start with when it's the weekly amount: that's this week's
    // pickup, reserved in the shop. A different amount may be an extra.
    const match = weeklyMatchFor(o, schedules, today);
    setAsWeekly(match !== null && Number(match.schedule.quantity) === Number(o.quantity));
    setError(null);
    setNote(null);
  };

  const handlePickup = async () => {
    if (!pickupOrder || pickupProblem) return;
    setBusy(true);
    setError(null);
    try {
      const handOver = {
        orderId: pickupOrder.id,
        finalQuantity: Number(finalQuantity),
        paymentMethod: paymentMethod === "" ? null : paymentMethod,
        amountPaid: amountPaid.trim() === "" ? null : Number(amountPaid),
      };
      let said = `Order ${pickupOrder.id} collected.`;
      if (weekly && asWeekly) {
        const week = await collectAsWeekly({ ...handOver, scheduleId: weekly.schedule.id });
        said = `Order ${pickupOrder.id} collected as ${customerShort(customerById.get(pickupOrder.customer_id))}'s weekly pickup for ${weekLabel(week)}${
          weekly.schedule.own_jars ? ", in their own jars" : ""
        }.`;
      } else {
        await completePickup(handOver);
      }
      await refresh();
      setPickingUp(null);
      setLastCollected(pickupOrder.id);
      setNote(said);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async (o: RealOrder) => {
    setBusy(true);
    setError(null);
    try {
      const now = await undoPickup(o.id);
      await refresh();
      setUndoing(null);
      setLastCollected(null);
      const name = customerShort(customerById.get(o.customer_id));
      setNote(
        now === "cancelled"
          ? `Pickup undone. It was ${name}'s weekly pickup with no reservation, so order ${o.id} is cancelled and the stock is back on the shelf.`
          : `Pickup undone. Order ${o.id} is waiting for ${name} again, with the stock held for it.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  /** "Are you sure", with what will change, under a finished order. */
  const undoConfirm = (o: RealOrder) => {
    const p = productById.get(o.product_id);
    const words = undoPickupWords(o, {
      customer: customerShort(customerById.get(o.customer_id)),
      product: p?.name ?? "the order",
      unit: p?.unit ?? "",
    });
    return (
      <div className="pickup-row undo-row" role="group" aria-label={`Undo pickup of order ${o.id}`}>
        <div style={{ flexBasis: "100%" }}>
          <strong style={{ fontSize: 15 }}>{words.headline}</strong>
          <ul className="undo-row__changes">
            {words.changes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <Button variant="filled" size="sm" disabled={busy} onClick={() => void handleUndo(o)}>
          {busy ? "Undoing…" : "Undo pickup"}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => setUndoing(null)}>
          Keep it
        </Button>
      </div>
    );
  };

  const handleCancel = async (o: RealOrder) => {
    setBusy(true);
    setError(null);
    try {
      await cancelOrder(o.id);
      await refresh();
      setPickingUp(null);
      setNote(`Order ${o.id} cancelled — the stock is back on the shelf.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReserve = async () => {
    if (reserveProblem) return;
    setBusy(true);
    setError(null);
    try {
      const id = await reserveFor({
        productId: Number(resProduct),
        quantity: Number(resQuantity),
        customerId: resCustomer,
      });
      // The customer gets a confirmation; not awaited — the order stands.
      void notifyOrderPlaced(id);
      await refresh();
      setReserving(false);
      setResQuantity("");
      setNote(`Order ${id} reserved. ${customerShort(customerById.get(resCustomer))} is being emailed a confirmation.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <OpsShell searchPlaceholder="An order, a customer…">
      <PageHeader
        eyebrow={business ? `${business.name} · store` : "Store"}
        title="Orders"
        actions={
          <Button
            variant="filled"
            disabled={load.state !== "ok" || businessId === null}
            onClick={() => {
              setReserving((v) => !v);
              setPickingUp(null);
              setError(null);
            }}
          >
            {reserving ? "Cancel" : "Reserve for someone"}
          </Button>
        }
      />

      {load.state === "loading" && (
        <p style={{ fontSize: 14, color: "var(--ink-muted)", padding: "16px 8px" }}>Loading…</p>
      )}
      {load.state === "error" && (
        <p style={{ fontSize: 14, color: "var(--red)", padding: "16px 8px" }}>Couldn't load orders: {load.message}</p>
      )}

      {load.state === "ok" && (
        <>
          <div className="stat-row">
            <StatTile value={totals.open || "—"} label="Waiting for pickup" />
            <StatTile value={totals.openQuantity || "—"} label="Units promised" />
            <StatTile value={totals.takings ? money(totals.takings) : "—"} label="Taken so far" />
            <StatTile value={totals.owed ? money(totals.owed) : "—"} label="Still owed" />
          </div>

          {error && <p style={{ fontSize: 13, color: "var(--red)", padding: "12px 0" }}>{error}</p>}
          <SaveToast note={note} onDone={() => setNote(null)} />

          {reserving && (
            <div className="order-form">
              <div className="eyebrow" style={{ marginBottom: 8 }}>
                Reserve on a customer's behalf
              </div>
              <div className="order-form__fields">
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Customer</div>
                  <select className="order-select" value={resCustomer} onChange={(e) => setResCustomer(e.target.value)}>
                    <option value="">Pick a customer…</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {customerName(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Product</div>
                  <select className="order-select" value={resProduct} onChange={(e) => setResProduct(e.target.value)}>
                    <option value="">Pick a product…</option>
                    {products.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name} — {p.openToShop} {p.unit} free
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Quantity</div>
                  <input
                    className="order-select"
                    type="number"
                    min="0"
                    step="0.001"
                    inputMode="decimal"
                    value={resQuantity}
                    onChange={(e) => setResQuantity(e.target.value)}
                  />
                </label>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                <Button variant="filled" size="sm" disabled={busy || reserveProblem !== null} onClick={() => void handleReserve()}>
                  {busy ? "Reserving…" : "Reserve"}
                </Button>
                {reserveProblem && <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>{reserveProblem}</span>}
              </div>
              <p style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 12 }}>
                This holds the stock the same way the shop does — it won't sell what's already promised to a weekly
                schedule.
              </p>
            </div>
          )}

          {/* ── waiting for pickup ── */}
          <div className="serif" style={{ fontSize: 21, margin: "32px 0 12px" }}>
            Waiting for pickup
          </div>

          {open.length === 0 ? (
            <Callout>
              Nothing is waiting to be collected. Reservations made in the <ShopLink>shop</ShopLink> appear here,
              and you can add one yourself with "Reserve for someone".
            </Callout>
          ) : (
            <>
              <TableFilter view={openView} label="Filter orders waiting for pickup" noun="orders" />
              <GridRow cols={OPEN_COLS} mobileCols={OPEN_COLS_SM} as="header">
                <SortHeader view={openView} col="who">Customer · product</SortHeader>
                <SortHeader view={openView} col="reserved" className="hide-sm">Reserved</SortHeader>
                <SortHeader view={openView} col="qty" className="text-right">Qty</SortHeader>
                <SortHeader view={openView} col="value" className="text-right">Value</SortHeader>
                <span className="text-right">Actions</span>
              </GridRow>

              {openView.rows.map((o) => {
                const c = customerById.get(o.customer_id);
                const p = productById.get(o.product_id);
                const waiting = daysWaiting(o, today);
                const value = expectedValue(o, p?.price);
                return (
                  <div key={o.id}>
                    <GridRow cols={OPEN_COLS} mobileCols={OPEN_COLS_SM} as="body">
                      <span style={{ minWidth: 0 }}>
                        <button
                          type="button"
                          className="order-open serif"
                          style={{ fontSize: 17 }}
                          aria-label={`Open order ${o.id}, ${customerName(c)}`}
                          onClick={() => openDetail(o.id)}
                        >
                          {customerName(c)}
                        </button>
                        <br />
                        <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                          {p?.name ?? `Product ${o.product_id}`} · order {o.id}
                        </span>
                      </span>
                      <span className="hide-sm" style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                        {waiting === null ? "—" : waiting === 0 ? "today" : `${waiting} day${waiting === 1 ? "" : "s"} ago`}
                        {waiting !== null && waiting >= 7 && (
                          <>
                            {" "}
                            <Pill variant="outline">stale</Pill>
                          </>
                        )}
                      </span>
                      <span className="mono text-right">
                        {o.quantity} {p?.unit ?? ""}
                      </span>
                      <span className="mono text-right">{value === null ? "—" : money(value)}</span>
                      <span style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                        <button type="button" className="link-button mono" onClick={() => startPickup(o)}>
                          picked up
                        </button>
                        <button type="button" className="link-button mono" disabled={busy} onClick={() => void handleCancel(o)}>
                          cancel
                        </button>
                      </span>
                    </GridRow>

                    {pickingUp === o.id && (
                      <div className="pickup-row">
                        <label style={{ fontSize: 13 }}>
                          <div className="eyebrow">Collected</div>
                          <input
                            className="order-select"
                            style={{ width: 100 }}
                            type="number"
                            min="0"
                            max={o.quantity}
                            step="0.001"
                            inputMode="decimal"
                            value={finalQuantity}
                            onChange={(e) => setFinalQuantity(e.target.value)}
                          />
                        </label>
                        <label style={{ fontSize: 13 }}>
                          <div className="eyebrow">Paid by</div>
                          <select
                            className="order-select"
                            value={paymentMethod}
                            onChange={(e) => setPaymentMethod(e.target.value)}
                          >
                            <option value="">Not paid</option>
                            {methods.map((m) => (
                              <option key={m.code} value={m.code}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label style={{ fontSize: 13 }}>
                          <div className="eyebrow">Amount</div>
                          <input
                            className="order-select"
                            style={{ width: 110 }}
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            placeholder="—"
                            value={amountPaid}
                            onChange={(e) => setAmountPaid(e.target.value)}
                          />
                        </label>
                        {weekly && (
                          <label className="pickup-weekly">
                            <input type="checkbox" checked={asWeekly} onChange={(e) => setAsWeekly(e.target.checked)} />
                            <span>
                              This is {customerShort(c)}'s weekly pickup for {weekLabel(weekly.week)} ({weekly.schedule.quantity}{" "}
                              {p?.unit ?? ""} every {weekly.schedule.day}
                              {weekly.schedule.own_jars ? ", their own jars" : ""})
                            </span>
                          </label>
                        )}
                        <Button variant="filled" size="sm" disabled={busy || pickupProblem !== null} onClick={() => void handlePickup()}>
                          {busy ? "Saving…" : "Complete"}
                        </Button>
                        <Button size="sm" onClick={() => setPickingUp(null)}>
                          Cancel
                        </Button>
                        <span style={{ fontSize: 13, color: pickupProblem ? "var(--red)" : "var(--ink-muted)", flexBasis: "100%" }}>
                          {pickupProblem ??
                            (Number(finalQuantity) < Number(o.quantity)
                              ? `Short pickup — ${Math.round((Number(o.quantity) - Number(finalQuantity)) * 1000) / 1000} ${p?.unit ?? ""} goes back on the shelf.`
                              : "Leave the amount blank to record a collection with no payment.")}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}

          {/* ── history ── */}
          <NoMatches view={openView} />

          {/* The pickup just recorded, with a way back while it's fresh. */}
          {(() => {
            const just = done.find((o) => o.id === lastCollected && o.status === "completed");
            if (!just) return null;
            const p = productById.get(just.product_id);
            return (
              <div className="just-collected">
                {undoing === just.id && detailId !== just.id ? (
                  undoConfirm(just)
                ) : (
                  <p>
                    {customerShort(customerById.get(just.customer_id))}'s {just.quantity} {p?.unit ?? ""} of {p?.name ?? "the order"}{" "}
                    (#{just.id}) is marked picked up. Wrong order?{" "}
                    <button type="button" className="link-button mono" onClick={() => setUndoing(just.id)}>
                      undo pickup
                    </button>
                  </p>
                )}
              </div>
            );
          })()}

          {done.length > 0 && (
            <>
              <div className="section__head" style={{ margin: "32px 0 12px" }}>
                <div className="serif" style={{ fontSize: 21 }}>
                  Finished
                  <span className="mono" style={{ fontSize: 13, color: "var(--ink-muted)" }}> · {done.length}</span>
                </div>
                <button type="button" className="link-button mono" onClick={() => setShowDone((v) => !v)}>
                  {showDone ? "hide" : "show"}
                </button>
              </div>

              {showDone && (
                <>
                  <TableFilter view={doneView} label="Filter finished orders" noun="orders" />
                  <GridRow cols={DONE_COLS} mobileCols={DONE_COLS_SM} as="header">
                    <SortHeader view={doneView} col="when">Date</SortHeader>
                    <SortHeader view={doneView} col="who">Customer · product</SortHeader>
                    <SortHeader view={doneView} col="status" className="hide-sm">Status</SortHeader>
                    <SortHeader view={doneView} col="qty" className="text-right">Qty</SortHeader>
                    <SortHeader view={doneView} col="total" className="text-right">Total</SortHeader>
                    <SortHeader view={doneView} col="paid" className="text-right hide-sm">Paid</SortHeader>
                  </GridRow>
                  {doneView.rows.map((o) => {
                    const c = customerById.get(o.customer_id);
                    const p = productById.get(o.product_id);
                    const when = (o.picked_up_date ?? o.cancelled_date ?? o.reserved_date)?.slice(0, 10) ?? "—";
                    return (
                      <div key={o.id}>
                      <GridRow cols={DONE_COLS} mobileCols={DONE_COLS_SM} as="body" highlight={o.status === "cancelled"}>
                        <span className="mono" style={{ fontSize: 13 }}>
                          {when}
                        </span>
                        <span style={{ minWidth: 0 }}>
                          <button
                            type="button"
                            className="order-open"
                            style={{ fontSize: 15 }}
                            aria-label={`Open order ${o.id}, ${customerName(c)}`}
                            onClick={() => openDetail(o.id)}
                          >
                            {customerShort(c)}
                          </button>
                          <span style={{ fontSize: 13, color: "var(--ink-muted)" }}> · {p?.name ?? o.product_id}</span>
                          {o.status === "completed" && undoing !== o.id && (
                            <>
                              <br />
                              <button
                                type="button"
                                className="link-button mono"
                                aria-label={`undo pickup of order ${o.id}`}
                                onClick={() => setUndoing(o.id)}
                              >
                                undo pickup
                              </button>
                            </>
                          )}
                        </span>
                        <span className="hide-sm">
                          <Pill variant={o.status === "completed" ? "outline-green" : "outline"}>{o.status}</Pill>
                        </span>
                        <span className="mono text-right">{o.quantity}</span>
                        <span className="mono text-right">{o.total_cost === null ? "—" : money(Number(o.total_cost))}</span>
                        <span className="mono text-right hide-sm" style={{ color: "var(--ink-muted)" }}>
                          {o.amount_paid === null ? "—" : `${money(Number(o.amount_paid))}${o.payment_method ? ` ${o.payment_method}` : ""}`}
                        </span>
                      </GridRow>
                      {undoing === o.id && lastCollected !== o.id && detailId !== o.id && undoConfirm(o)}
                      </div>
                    );
                  })}
                  <NoMatches view={doneView} />
                </>
              )}
            </>
          )}

          {detailOrder && (
            <OrderDetail
              order={detailOrder}
              customer={customerById.get(detailOrder.customer_id)}
              product={productById.get(detailOrder.product_id)}
              schedule={schedules.find((x) => x.id === detailOrder.schedule_id)}
              me={userId}
              people={people}
              busy={busy}
              undo={undoing === detailOrder.id ? undoConfirm(detailOrder) : null}
              onClose={closeDetail}
              onPickUp={() => {
                closeDetail();
                startPickup(detailOrder);
              }}
              onCancel={() => void handleCancel(detailOrder)}
              onStartUndo={() => setUndoing(detailOrder.id)}
            />
          )}
          {load.state === "ok" && detailId !== null && !detailOrder && (
            <p className="gnd-error" role="status">
              Order #{detailId} isn't on this farm's list.{" "}
              <button type="button" className="link-button mono" onClick={closeDetail}>
                dismiss
              </button>
            </p>
          )}

          <p style={{ fontSize: 13, color: "var(--ink-muted)", paddingTop: 24 }}>
            Stock comes from <Link to="/store/products">Store → Products</Link>. Completing a pickup consumes the
            oldest batches first and prices the order from the product's current price.
          </p>
        </>
      )}
    </OpsShell>
  );
}

const EMPTY_ORDERS: RealOrder[] = [];
const EMPTY_CUSTOMERS: Customer[] = [];
const EMPTY_PRODUCTS: ProductWithInventory[] = [];
const EMPTY_METHODS: PaymentMethodOption[] = [];
const EMPTY_SCHEDULES: Schedule[] = [];
const EMPTY_PEOPLE: Person[] = [];

/** "Sun, Dec 13" for a week of a weekly order. */
const weekLabel = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
