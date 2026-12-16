import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { OpsShell, PageHeader } from "../components/shell/OpsShell";
import { Pill, Button, StatTile, GridRow, Callout, SaveToast, RowMenu, NoMatches, SortHeader, TableFilter, useTableView } from "../components/ui";
import { fetchStoreData, type ProductWithInventory } from "../lib/store-data";
import { customerName, fetchCustomers, type Customer } from "../lib/orders";
import {
  cancelSchedule,
  createSchedule,
  fetchSchedules,
  fulfilPickup,
  HOLD_DAYS,
  isActive,
  isHeld,
  nextPickup,
  resumeSchedule,
  setOwnJars,
  skipWeek,
  untilLabel,
  updateSchedule,
  validateHandOver,
  validateSchedule,
  WEEKDAYS,
  type Schedule,
  type Weekday,
} from "../lib/schedules";
import { weeklyCommitment } from "../lib/forecast";
import { useWorkspace } from "../lib/workspace";
import { fetchPaymentMethods, methodCodes, type PaymentMethodOption } from "../lib/payment-methods";
import { ShopLink } from "../components/shell/ShopLink";
import "./store-orders.css";
import { todayLocal } from "../lib/local-time";

/**
 * Standing weekly orders — the subscription side of the store.
 *
 * A pickup inside the hold window has already taken its stock out of what
 * the shop can sell, so those rows are marked: that's the difference between
 * "promised eventually" and "spoken for now".
 */

const todayIso = todayLocal;

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      schedules: Schedule[];
      customers: Customer[];
      products: ProductWithInventory[];
      methods: PaymentMethodOption[];
    };

/** What's open under a row: recording the pickup, changing it, or stopping it. */
type Panel = { id: number; kind: "pickup" | "change" | "stop" } | null;

const COLS = "1fr 110px 90px 130px 170px";
// On a phone the buttons take a line of their own under the row (see
// .weekly-actions in store-orders.css), so the row is name and date.
const COLS_SM = "minmax(0, 1fr) auto";

export default function StoreSchedules() {
  const { business, farmId } = useWorkspace();
  const businessId = business?.id ?? null;

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  // Recording a week's pickup.
  const [takenQty, setTakenQty] = useState("");
  const [paidBy, setPaidBy] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  // Changing a weekly order.
  const [editDay, setEditDay] = useState("");
  const [editQty, setEditQty] = useState("");
  const [editNote, setEditNote] = useState("");

  const [adding, setAdding] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [day, setDay] = useState<string>("Thursday");
  const [startDate, setStartDate] = useState("");
  // The customer fills their own jars, so none of the farm's go out.
  const [ownJars, setOwnJarsDraft] = useState(false);

  const refresh = useCallback(async () => {
    if (businessId === null) {
      setLoad({ state: "ok", schedules: [], customers: [], products: [], methods: [] });
      return;
    }
    const [schedules, customers, store, methods] = await Promise.all([
      fetchSchedules(businessId),
      fetchCustomers(businessId),
      fetchStoreData({ businessId, farmId }),
      fetchPaymentMethods(businessId),
    ]);
    setLoad({ state: "ok", schedules, customers, products: store.products, methods });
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

  const schedules = load.state === "ok" ? load.schedules : EMPTY_SCHEDULES;
  const customers = load.state === "ok" ? load.customers : EMPTY_CUSTOMERS;
  const products = load.state === "ok" ? load.products : EMPTY_PRODUCTS;
  const methods = load.state === "ok" ? load.methods : EMPTY_METHODS;

  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const today = todayIso();
  // Whether a product goes home in jars at all — the own-jars choice is only
  // offered where there are jars to be counted.
  const inJars = (pid: number | string) => (productById.get(Number(pid))?.jars_per_unit ?? null) !== null;

  const active = schedules.filter(isActive);
  const cancelledCount = schedules.length - active.length;
  const visible = showCancelled ? schedules : active;
  const view = useTableView(visible, [
    {
      key: "who",
      value: (s) => customerName(customerById.get(s.customer_id)),
      text: (s) =>
        `${customerName(customerById.get(s.customer_id))} ${productById.get(s.product_id)?.name ?? ""} ${s.note} ${
          s.own_jars ? "own jars" : ""
        }`,
    },
    // Sunday first, the way the week runs.
    { key: "day", value: (s) => WEEKDAYS.indexOf(s.day as Weekday), text: (s) => s.day },
    { key: "next", value: (s) => (isActive(s) ? nextPickup(s, todayIso()) : null) },
  ]);

  const held = active.filter((s) => isHeld(s, today));
  const heldUnits = held.reduce((sum, s) => sum + Number(s.quantity), 0);

  const problem = validateSchedule({ productId, customerId, quantity, day, startDate, todayIso: today });

  const openPickup = (s: Schedule) => {
    setPanel({ id: s.id, kind: "pickup" });
    setTakenQty(String(s.quantity));
    setPaidBy(methods[0]?.code ?? "");
    const price = productById.get(s.product_id)?.price;
    setPaidAmount(price === null || price === undefined ? "" : String(Math.round(Number(price) * Number(s.quantity) * 100) / 100));
    setError(null);
  };
  const openChange = (s: Schedule) => {
    setPanel({ id: s.id, kind: "change" });
    setEditDay(s.day);
    setEditQty(String(s.quantity));
    setEditNote(s.note);
    setError(null);
  };
  const handOverProblem =
    panel?.kind === "pickup"
      ? validateHandOver({ quantity: takenQty, paymentMethod: paidBy, amountPaid: paidAmount, allowed: methodCodes(methods) })
      : null;
  const changeProblem =
    panel?.kind === "change"
      ? validateSchedule({ productId: "x", customerId: "x", quantity: editQty, day: editDay, startDate: "", todayIso: today })
      : null;

  const act = async (fn: () => Promise<unknown>, message?: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
      if (message) setNote(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = () =>
    act(async () => {
      if (businessId === null || problem) return;
      await createSchedule({
        businessId,
        customerId,
        productId: Number(productId),
        quantity: Number(quantity),
        day: day as Weekday,
        startDate: startDate || null,
        ownJars: inJars(productId) && ownJars,
      });
      setAdding(false);
      setQuantity("");
      setOwnJarsDraft(false);
    }, "Standing order created.");

  return (
    <OpsShell searchPlaceholder="A customer, a day…">
      <PageHeader
        eyebrow={business ? `${business.name} · store` : "Store"}
        title="Weekly pickups"
        actions={
          <Button
            variant="filled"
            disabled={load.state !== "ok" || businessId === null}
            onClick={() => {
              setAdding((v) => !v);
              setError(null);
            }}
          >
            {adding ? "Cancel" : "New standing order"}
          </Button>
        }
      />

      {load.state === "loading" && (
        <p style={{ fontSize: 14, color: "var(--ink-muted)", padding: "16px 8px" }}>Loading…</p>
      )}
      {load.state === "error" && (
        <p style={{ fontSize: 14, color: "var(--red)", padding: "16px 8px" }}>Couldn't load: {load.message}</p>
      )}

      {load.state === "ok" && (
        <>
          <div className="stat-row">
            <StatTile value={active.length || "—"} label="Standing orders" />
            <StatTile value={held.length || "—"} label={`Due within ${HOLD_DAYS} days`} />
            <StatTile value={heldUnits || "—"} label="Units held back" />
            <StatTile
              value={products.reduce((s, p) => s + weeklyCommitment(active, p.id), 0) || "—"}
              label="Promised weekly"
            />
          </div>

          {error && <p style={{ fontSize: 13, color: "var(--red)", padding: "12px 0" }}>{error}</p>}
          <SaveToast note={note} onDone={() => setNote(null)} />

          {adding && (
            <div className="order-form">
              <div className="eyebrow" style={{ marginBottom: 8 }}>
                New standing order
              </div>
              <div className="order-form__fields">
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Customer</div>
                  <select className="order-select" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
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
                  <select className="order-select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                    <option value="">Pick a product…</option>
                    {products.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Every</div>
                  <select className="order-select" value={day} onChange={(e) => setDay(e.target.value)}>
                    {WEEKDAYS.map((d) => (
                      <option key={d} value={d}>
                        {d}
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
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                  />
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Starting (optional)</div>
                  <input
                    className="order-select"
                    type="date"
                    min={today}
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </label>
              </div>
              {productId !== "" && inJars(productId) && (
                <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, marginTop: 12 }}>
                  <input type="checkbox" checked={ownJars} onChange={(e) => setOwnJarsDraft(e.target.checked)} />
                  They bring their own jars
                </label>
              )}
              <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                <Button variant="filled" size="sm" disabled={busy || problem !== null} onClick={() => void handleCreate()}>
                  {busy ? "Saving…" : "Create"}
                </Button>
                {problem && <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>{problem}</span>}
              </div>
              <p style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 12 }}>
                This repeats every week until it's cancelled. Stock is only held back once a pickup is within{" "}
                {HOLD_DAYS} days — before that it stays available in the shop.
              </p>
            </div>
          )}

          {active.length === 0 && !adding ? (
            <Callout>
              No standing orders yet. A customer can start one from the <ShopLink>shop</ShopLink>, or you can add
              one here on their behalf.
            </Callout>
          ) : (
            <>
              <div className="section__head" style={{ margin: "32px 0 12px" }}>
                <div className="serif" style={{ fontSize: 21 }}>
                  On the schedule
                </div>
                {cancelledCount > 0 && (
                  <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={showCancelled}
                      onChange={(e) => setShowCancelled(e.target.checked)}
                    />
                    Show {cancelledCount} cancelled
                  </label>
                )}
              </div>

              <TableFilter view={view} label="Filter weekly pickups" noun="weekly orders" />
              <GridRow cols={COLS} mobileCols={COLS_SM} as="header">
                <SortHeader view={view} col="who">Customer · weekly order</SortHeader>
                <SortHeader view={view} col="day" className="hide-sm">Every</SortHeader>
                <SortHeader view={view} col="next">Next</SortHeader>
                <span className="hide-sm" />
                <span className="hide-sm" />
              </GridRow>

              {view.rows.map((s) => {
                const c = customerById.get(s.customer_id);
                const p = productById.get(s.product_id);
                const next = nextPickup(s, today);
                const holding = isHeld(s, today);
                const cancelled = !isActive(s);
                const who = customerName(c);
                const open = panel?.id === s.id ? panel.kind : null;
                const unit = p?.unit ?? "";
                return (
                  <div key={s.id} className={open ? "weekly-row weekly-row--open" : "weekly-row"}>
                    <GridRow cols={COLS} mobileCols={COLS_SM} as="body" highlight={cancelled}>
                      <span style={{ minWidth: 0 }}>
                        <span className="serif" style={{ fontSize: 17 }}>
                          {who}
                        </span>
                        <br />
                        <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                          {s.quantity} {unit} {p?.name.toLowerCase() ?? `product ${s.product_id}`}
                          <span className="show-sm-inline"> every {s.day}</span>
                          {inJars(s.product_id) && (s.own_jars ? " · their own jars" : " · your jars")}
                          {s.fulfilled_dates.length > 0 && ` · ${s.fulfilled_dates.length} picked up`}
                          {s.skipped_dates.length > 0 && ` · ${s.skipped_dates.length} skipped`}
                          {s.note && ` · ${s.note}`}
                        </span>
                      </span>
                      <span className="hide-sm" style={{ fontSize: 13 }}>
                        {s.day}
                      </span>
                      <span style={{ fontSize: 13, minWidth: 0 }}>
                        {cancelled ? (
                          <Pill variant="outline">stopped</Pill>
                        ) : (
                          <>
                            <span className="mono">{next ? shortDay(next) : "—"}</span>
                            <br />
                            <span style={{ color: holding ? "var(--ochre)" : "var(--ink-muted)" }}>
                              {untilLabel(next, today)}
                            </span>
                          </>
                        )}
                      </span>
                      <span className="hide-sm" style={{ fontSize: 13 }}>
                        {holding && !cancelled && <Pill variant="outline-green">held</Pill>}
                      </span>
                      <span className="weekly-actions">
                        {cancelled ? (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => void act(() => resumeSchedule(s.id), `${who}'s ${s.day} pickup is back on.`)}
                          >
                            Resume
                          </Button>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              className="weekly-actions__main"
                              variant={holding ? "filled" : "outline"}
                              disabled={busy || !next}
                              aria-expanded={open === "pickup"}
                              onClick={() => (open === "pickup" ? setPanel(null) : openPickup(s))}
                            >
                              Picked up
                            </Button>
                            <RowMenu
                              label={`More for ${who}'s ${s.day} pickup`}
                              disabled={busy}
                              items={[
                                {
                                  label: next ? `Skip ${shortDay(next)}` : "Skip a week",
                                  disabled: !next,
                                  onSelect: () =>
                                    next && void act(() => skipWeek(s, next), `Skipped ${who}'s ${shortDay(next)} pickup.`),
                                },
                                ...(inJars(s.product_id)
                                  ? [
                                      {
                                        label: s.own_jars ? "Switch to your jars" : "Switch to their own jars",
                                        onSelect: () =>
                                          void act(
                                            () => setOwnJars(s.id, !s.own_jars),
                                            s.own_jars
                                              ? `From the next pickup, ${who} takes your jars.`
                                              : `From the next pickup, ${who} brings their own jars.`,
                                          ),
                                      },
                                    ]
                                  : []),
                                { label: "Change day, amount or note…", onSelect: () => openChange(s) },
                                {
                                  label: "Stop weekly order…",
                                  danger: true,
                                  onSelect: () => {
                                    setPanel({ id: s.id, kind: "stop" });
                                    setError(null);
                                  },
                                },
                              ]}
                            />
                          </>
                        )}
                      </span>
                    </GridRow>

                    {open === "pickup" && next && (
                      <div className="pickup-row">
                        <span className="weekly-panel__title">
                          {who}'s pickup for {shortDay(next)}
                        </span>
                        <label style={{ fontSize: 13 }}>
                          <div className="eyebrow">Took ({unit})</div>
                          <input
                            className="order-select mono"
                            style={{ width: 100 }}
                            type="number"
                            min="0"
                            step="0.5"
                            inputMode="decimal"
                            value={takenQty}
                            onChange={(e) => setTakenQty(e.target.value)}
                          />
                        </label>
                        <label style={{ fontSize: 13 }}>
                          <div className="eyebrow">Paid by</div>
                          <select className="order-select" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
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
                            className="order-select mono"
                            style={{ width: 110 }}
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            placeholder="—"
                            value={paidAmount}
                            onChange={(e) => setPaidAmount(e.target.value)}
                          />
                        </label>
                        <Button
                          variant="filled"
                          size="sm"
                          disabled={busy || handOverProblem !== null}
                          onClick={() =>
                            void act(async () => {
                              await fulfilPickup({
                                scheduleId: s.id,
                                quantity: Number(takenQty),
                                paymentMethod: paidBy === "" ? null : paidBy,
                                amountPaid: paidAmount.trim() === "" ? null : Number(paidAmount),
                              });
                              setPanel(null);
                            }, `Recorded ${who}'s ${shortDay(next)} pickup. Next one: the following ${s.day}.`)
                          }
                        >
                          {busy ? "Saving…" : "Record pickup"}
                        </Button>
                        <Button size="sm" onClick={() => setPanel(null)}>
                          Cancel
                        </Button>
                        <span className="weekly-panel__hint" style={{ color: handOverProblem ? "var(--red)" : undefined }}>
                          {handOverProblem ??
                            (inJars(s.product_id)
                              ? s.own_jars
                                ? "In their own jars: none of yours go out."
                                : "In your jars: they're added to the jars they have of yours."
                              : "Leave Amount blank if they haven't paid yet.")}
                        </span>
                      </div>
                    )}

                    {open === "change" && (
                      <div className="pickup-row">
                        <span className="weekly-panel__title">Change {who}'s weekly order</span>
                        <label style={{ fontSize: 13 }}>
                          <div className="eyebrow">Every</div>
                          <select className="order-select" value={editDay} onChange={(e) => setEditDay(e.target.value)}>
                            {WEEKDAYS.map((d) => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label style={{ fontSize: 13 }}>
                          <div className="eyebrow">Amount ({unit})</div>
                          <input
                            className="order-select mono"
                            style={{ width: 100 }}
                            type="number"
                            min="0"
                            step="0.5"
                            inputMode="decimal"
                            value={editQty}
                            onChange={(e) => setEditQty(e.target.value)}
                          />
                        </label>
                        <label style={{ fontSize: 13, flex: "1 1 200px" }}>
                          <div className="eyebrow">Note</div>
                          <input className="order-select" value={editNote} onChange={(e) => setEditNote(e.target.value)} />
                        </label>
                        <Button
                          variant="filled"
                          size="sm"
                          disabled={busy || changeProblem !== null}
                          onClick={() =>
                            void act(async () => {
                              await updateSchedule(s.id, { quantity: Number(editQty), day: editDay as Weekday, note: editNote });
                              setPanel(null);
                            }, `Saved: ${who} picks up ${Number(editQty)} ${unit} every ${editDay}.`)
                          }
                        >
                          {busy ? "Saving…" : "Save"}
                        </Button>
                        <Button size="sm" onClick={() => setPanel(null)}>
                          Cancel
                        </Button>
                        {changeProblem && (
                          <span className="weekly-panel__hint" style={{ color: "var(--red)" }}>
                            {changeProblem}
                          </span>
                        )}
                      </div>
                    )}

                    {open === "stop" && (
                      <div className="pickup-row">
                        <span className="weekly-panel__title">
                          Stop {who}'s {s.day} pickup? The pickups already made stay on record, and you can resume it
                          later.
                        </span>
                        <Button
                          variant="filled"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              await cancelSchedule(s.id);
                              setPanel(null);
                            }, `Stopped ${who}'s ${s.day} pickup.`)
                          }
                        >
                          {busy ? "Stopping…" : "Yes, stop it"}
                        </Button>
                        <Button size="sm" onClick={() => setPanel(null)}>
                          Keep it
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}

              <NoMatches view={view} />
              <p style={{ fontSize: 13, color: "var(--ink-muted)", paddingTop: 16 }}>
                "Picked up" records that week's pickup with how it was paid, the same as{" "}
                <Link to="/store/orders">Orders</Link>, and moves the next one to the following week. The ⋯ menu skips
                one week, switches whose jars it goes home in, changes the order, or stops it. A stopped order keeps
                its history and can be resumed.
              </p>
            </>
          )}
        </>
      )}
    </OpsShell>
  );
}

const EMPTY_SCHEDULES: Schedule[] = [];
const EMPTY_CUSTOMERS: Customer[] = [];
const EMPTY_PRODUCTS: ProductWithInventory[] = [];
const EMPTY_METHODS: PaymentMethodOption[] = [];

/** "Sun, Dec 20" for a pickup date. */
const shortDay = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
