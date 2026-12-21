import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { OpsShell, PageHeader } from "../components/shell/OpsShell";
import { Pill, Button, StatTile, GridRow, Callout, InfoTip, SaveToast, NoMatches, SortHeader, TableFilter, useTableView } from "../components/ui";
import {
  cancelOrder,
  changeReservation,
  customerName,
  expectedValue,
  fetchCustomers,
  fetchOrders,
  type Customer,
  type RealOrder,
} from "../lib/orders";
import { quantityLabel, quantityOptions, stepFor } from "../lib/quantities";
import {
  deleteCustomer,
  hasLogin,
  isArchived,
  isDeleted,
  setArchived,
  updateCustomer,
  validateCustomer,
} from "../lib/customers";
import { groupByDate, outstanding, type CustomerOrder } from "../lib/customer";
import { fetchStoreData, type ProductWithInventory } from "../lib/store-data";
import {
  fetchJarBalances,
  fetchJarLines,
  jarWords,
  recordJarReturn,
  setJarCount,
  validateJarCount,
  validateJarReturn,
  type JarLine,
} from "../lib/jars";
import { useWorkspace } from "../lib/workspace";
import { CustomerWeeklyPickups } from "../components/store/CustomerWeeklyPickups";
import { approvedNote, decideStoreAccess, fetchStoreAccess, type AccessRow } from "../lib/store-access";
import { agoInWords } from "../lib/store-alerts";
import "./store-orders.css";
import "./store-customer.css";
import { formatPhone } from "../lib/phone";

/**
 * One customer: who they are, what they've bought, and the two ways to take
 * them off the list.
 *
 * The purchase history is built with groupByDate and outstanding from
 * lib/customer.ts — the same functions the shop's Account tab uses. A
 * RealOrder carries every field a CustomerOrder needs, so the farmer is
 * looking at the customer's own history rather than a second rendering of it
 * that could drift.
 */

const money = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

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

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      customer: Customer | null;
      orders: RealOrder[];
      products: ProductWithInventory[];
      /** How many of the farm's jars they have, and the lines behind it. */
      jarsHeld: number;
      jarLines: JarLine[];
      /** Whether they may shop at the store, if they've asked (082). */
      access: AccessRow | null;
    };

export default function StoreCustomerDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { business, farmId } = useWorkspace();
  const businessId = business?.id ?? null;

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ first_name: "", last_name: "", email: "", phone: "" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Jars: a return the customer didn't enter, or the count put right.
  const [jarsBack, setJarsBack] = useState("");
  const [jarCount, setJarCountDraft] = useState("");
  // The lines behind the count. Folded away: the number is what the page is
  // opened for, and the history is for when the number looks wrong.
  const [showJarHistory, setShowJarHistory] = useState(false);
  // An order waiting for pickup, being changed or cancelled.
  const [changing, setChanging] = useState<{ id: number; quantity: string } | null>(null);
  const [cancelling, setCancelling] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    if (businessId === null) {
      setLoad({ state: "ok", customer: null, orders: [], products: [], jarsHeld: 0, jarLines: [], access: null });
      return;
    }
    const [customers, orders, store, balances, jarLines, access] = await Promise.all([
      fetchCustomers(businessId),
      fetchOrders(businessId),
      fetchStoreData({ businessId, farmId }),
      fetchJarBalances(businessId),
      fetchJarLines(businessId, id),
      fetchStoreAccess(businessId),
    ]);
    setLoad({
      state: "ok",
      customer: customers.find((c) => c.id === id) ?? null,
      orders: orders.filter((o) => o.customer_id === id),
      products: store.products,
      jarsHeld: balances.get(id) ?? 0,
      jarLines,
      access: access.get(id) ?? null,
    });
  }, [businessId, farmId, id]);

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

  const customer = load.state === "ok" ? load.customer : null;
  const orders = load.state === "ok" ? load.orders : EMPTY_ORDERS;
  const products = load.state === "ok" ? load.products : EMPTY_PRODUCTS;

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const productName = (pid: number) => productById.get(pid)?.name ?? `Product ${pid}`;
  const productUnit = (pid: number) => productById.get(pid)?.unit ?? "";

  const collected = orders.filter((o) => o.picked_up_date);
  const open = orders.filter((o) => o.status === "reserved");
  // Lifetime figures: what they were billed, and what actually came in.
  const billed = round2(collected.reduce((s, o) => s + Number(o.total_cost ?? 0), 0));
  const paid = round2(collected.reduce((s, o) => s + Number(o.amount_paid ?? 0), 0));
  const owed = round2(
    collected.reduce((s, o) => {
      const gap = outstanding(o as CustomerOrder);
      return gap !== null && gap > 0 ? s + gap : s;
    }, 0),
  );

  const past = orders.filter((o) => o.picked_up_date || o.cancelled_date);
  const waitingView = useTableView(open, [
    { key: "product", value: (o) => productName(o.product_id) },
    { key: "reserved", value: (o) => o.reserved_date },
    { key: "qty", value: (o) => Number(o.quantity) },
    { key: "value", value: (o) => expectedValue(o, productById.get(o.product_id)?.price) },
  ]);

  /** What a waiting order can be changed to: a step at a time, up to what
   * it holds plus what's unreserved. Its own quantity is always on the list. */
  const changeChoices = (o: RealOrder): number[] => {
    const p = productById.get(o.product_id);
    const cap = Number(o.quantity) + Math.max(0, p?.openToShop ?? 0);
    const choices = quantityOptions(p ? stepFor(p) : 1, cap);
    return choices.includes(Number(o.quantity))
      ? choices
      : [...choices, Number(o.quantity)].sort((a, b) => a - b);
  };

  const handleChange = async (o: RealOrder, quantity: number) => {
    setBusy(true);
    setError(null);
    try {
      await changeReservation(o.id, quantity);
      await refresh();
      setChanging(null);
      setNote(
        `Order #${o.id} is now ${quantityLabel(quantity, productUnit(o.product_id))} — the stock held for it moved with it.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOrder = async (o: RealOrder) => {
    setBusy(true);
    setError(null);
    try {
      await cancelOrder(o.id);
      await refresh();
      setCancelling(null);
      setNote(`Order #${o.id} cancelled — the stock is back on the shelf.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const jarsHeld = load.state === "ok" ? load.jarsHeld : 0;
  const jarLines = load.state === "ok" ? load.jarLines : EMPTY_LINES;
  // Shown on a farm that sells anything in jars, and for anyone with jars on
  // record whatever the shelf holds today.
  const showJars = jarLines.length > 0 || products.some((p) => (p.jars_per_unit ?? null) !== null);
  const jarsBackProblem = validateJarReturn(jarsBack, jarsHeld);
  const jarCountProblem = validateJarCount(jarCount);

  /** What a line on the jar record was, in words. */
  const jarLineWords = (line: JarLine): string => {
    if (line.kind === "pickup") {
      const order = line.orderId === null ? undefined : orders.find((o) => o.id === line.orderId);
      return order
        ? `Took home ${order.quantity} ${productUnit(order.product_id)} of ${productName(order.product_id).toLowerCase()}`
        : "Took jars home";
    }
    if (line.kind === "return") return "Returned";
    return "Count set";
  };

  const jarView = useTableView(jarLines, [
    { key: "what", value: (line) => jarLineWords(line) },
    { key: "when", value: (line) => line.at, text: (line) => new Date(line.at).toLocaleDateString() },
    { key: "jars", value: (line) => line.change },
  ]);
  // Filtered and sorted before it's grouped by day, so a sort orders the
  // orders within each day and the days stay newest first.
  const historyView = useTableView(past as CustomerOrder[], [
    { key: "product", value: (o) => productName(o.product_id) },
    { key: "qty", value: (o) => Number(o.quantity) },
    { key: "paid", value: (o) => (o.cancelled_date ? "cancelled" : (o.payment_method ?? "")) },
    { key: "total", value: (o) => (o.cancelled_date || o.total_cost === null ? null : Number(o.total_cost)) },
  ]);
  const days = groupByDate(historyView.rows);

  const access = load.state === "ok" ? load.access : null;
  const handleAccess = async (status: "approved" | "declined") => {
    if (!customer || businessId === null) return;
    setBusy(true);
    setError(null);
    try {
      const decided = await decideStoreAccess(businessId, customer.id, status);
      await refresh();
      setNote(status === "approved" ? approvedNote(customerName(customer), decided) : "Declined. They can't order.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleJars = async (change: () => Promise<number>, said: (left: number) => string) => {
    if (!customer || businessId === null) return;
    setBusy(true);
    setError(null);
    try {
      const left = await change();
      await refresh();
      setJarsBack("");
      setJarCountDraft("");
      setNote(said(left));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (c: Customer) => {
    setForm({
      first_name: c.first_name ?? "",
      last_name: c.last_name ?? "",
      email: c.email ?? "",
      phone: c.phone ?? "",
    });
    setEditing(true);
    setError(null);
    setNote(null);
  };

  const problem = editing ? validateCustomer(form) : null;

  const handleSave = async () => {
    if (!customer || problem) return;
    setBusy(true);
    setError(null);
    try {
      await updateCustomer(customer.id, form);
      await refresh();
      setEditing(false);
      setNote("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (archived: boolean) => {
    if (!customer) return;
    setBusy(true);
    setError(null);
    try {
      await setArchived(customer.id, archived);
      await refresh();
      setNote(
        archived
          ? "Archived. Every order they've placed is still on the books."
          : "Back on the active list.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!customer) return;
    setBusy(true);
    setError(null);
    try {
      await deleteCustomer(customer.id, businessId!);
      navigate("/store/customers");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <OpsShell searchPlaceholder="A customer…">
      <PageHeader
        eyebrow={
          <>
            <Link to="/store/customers">Customers</Link>
            {business ? ` · ${business.name}` : ""}
          </>
        }
        title={customer ? customerName(customer) : "Customer"}
        actions={
          customer && !editing ? (
            <Button variant="filled" onClick={() => startEdit(customer)}>
              Edit
            </Button>
          ) : undefined
        }
      />

      {load.state === "loading" && (
        <p style={{ fontSize: 14, color: "var(--ink-muted)", padding: "16px 8px" }}>Loading…</p>
      )}
      {load.state === "error" && (
        <p style={{ fontSize: 14, color: "var(--red)", padding: "16px 8px" }}>Couldn't load: {load.message}</p>
      )}
      {load.state === "ok" && !customer && (
        <Callout>
          No customer with that id in this business. They may have been removed — back to{" "}
          <Link to="/store/customers">Customers</Link>.
        </Callout>
      )}

      {customer && (
        <>
          {error && <p style={{ fontSize: 13, color: "var(--red)", padding: "12px 0" }}>{error}</p>}
          <SaveToast note={note} onDone={() => setNote(null)} />

          {access?.status === "pending" && (
            <div style={{ margin: "12px 0" }}>
              <Callout>
                <strong style={{ fontWeight: 500 }}>Waiting for your approval.</strong> They signed up for the store{" "}
                {agoInWords(access.requestedAt)} and can't order until you let them in.
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <Button variant="filled" size="sm" disabled={busy} onClick={() => void handleAccess("approved")}>
                    Approve
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => void handleAccess("declined")}>
                    Decline
                  </Button>
                </div>
              </Callout>
            </div>
          )}

          {access?.status === "declined" && (
            <div style={{ margin: "12px 0" }}>
              <Callout>
                <strong style={{ fontWeight: 500 }}>Declined.</strong> They can't order from the store.
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <Button size="sm" disabled={busy} onClick={() => void handleAccess("approved")}>
                    Approve them after all
                  </Button>
                </div>
              </Callout>
            </div>
          )}

          {isDeleted(customer) && (
            <div style={{ margin: "12px 0" }}>
              <Callout>
                <strong style={{ fontWeight: 500 }}>
                  Deleted their account
                  {customer.deleted_at &&
                    ` on ${new Date(customer.deleted_at).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}`}
                  .
                </strong>{" "}
                Their open reservations and weekly pickups were cancelled. Everything they bought is still here, and
                you can still edit their details. They can restore the account by signing in again.
              </Callout>
            </div>
          )}

          {isArchived(customer) && (
            <div style={{ margin: "12px 0" }}>
              <Callout>
                <strong style={{ fontWeight: 500 }}>Archived.</strong> They're off the active customer list and their
                history is untouched. Restore them below to put them back.
              </Callout>
            </div>
          )}

          <div className="stat-row">
            <StatTile value={collected.length || "—"} label="Orders collected" />
            <StatTile value={billed ? money(billed) : "—"} label="Lifetime purchases" />
            <StatTile value={paid ? money(paid) : "—"} label="Actually paid" />
            <StatTile value={owed ? money(owed) : "—"} label="Still owed" />
            {showJars && <StatTile value={jarsHeld || "—"} label="Jars out" />}
          </div>

          {/* ── who they are ── */}
          {editing ? (
            <div className="order-form">
              <div className="eyebrow" style={{ marginBottom: 8 }}>
                Edit customer
              </div>
              <div className="order-form__fields">
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">First name</div>
                  <input
                    className="order-select"
                    value={form.first_name}
                    onChange={(e) => setForm((f) => ({ ...f, first_name: e.target.value }))}
                  />
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Last name</div>
                  <input
                    className="order-select"
                    value={form.last_name}
                    onChange={(e) => setForm((f) => ({ ...f, last_name: e.target.value }))}
                  />
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Email</div>
                  <input
                    className="order-select"
                    value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  />
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Phone</div>
                  <input
                    className="order-select"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  />
                </label>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                <Button variant="filled" size="sm" disabled={busy || problem !== null} onClick={() => void handleSave()}>
                  {busy ? "Saving…" : "Save"}
                </Button>
                <Button size="sm" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                {problem && <span style={{ fontSize: 13, color: "var(--red)" }}>{problem}</span>}
              </div>
              <p style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 12 }}>
                {hasLogin(customer)
                  ? "The email here is for contact. It isn't what they sign in with — that lives with their login and can't be changed from the app."
                  : "They have no shop account, so none of this affects a login. A name or an email is enough; both are better."}
              </p>
            </div>
          ) : (
            <div className="customer-facts">
              <Fact label="Email" value={customer.email} />
              <Fact label="Phone" value={formatPhone(customer.phone) || "—"} />
              <Fact
                label="Role"
                value={<Pill variant={customer.role === "farmer" ? "outline-green" : "outline"}>{customer.role}</Pill>}
              />
              <Fact
                label={hasLogin(customer) ? "Signed up" : "Added"}
                value={customer.created_at ? new Date(customer.created_at).toLocaleDateString() : "—"}
              />
              <Fact
                label="Shop account"
                value={
                  hasLogin(customer) ? (
                    "can sign in"
                  ) : (
                    <span style={{ color: "var(--ink-muted)" }}>none — added at the farm</span>
                  )
                }
              />
              <Fact label="Open orders" value={open.length === 0 ? "none" : String(open.length)} />
            </div>
          )}

          {/* ── what they're waiting to collect ── */}
          {open.length > 0 && (
            <section className="customer-waiting" aria-label="Waiting for pickup">
              <div className="serif" style={{ fontSize: 21, margin: "32px 0 4px" }}>
                Waiting for pickup
              </div>
              <GridRow cols={WAIT_COLS} mobileCols={WAIT_COLS_SM} as="header">
                <SortHeader view={waitingView} col="product">Order</SortHeader>
                <SortHeader view={waitingView} col="reserved" className="hide-sm">Reserved</SortHeader>
                <SortHeader view={waitingView} col="qty" className="text-right">Qty</SortHeader>
                <SortHeader view={waitingView} col="value" className="text-right hide-sm">Value</SortHeader>
                <span className="text-right">Actions</span>
              </GridRow>
              {waitingView.rows.map((o) => {
                const value = expectedValue(o, productById.get(o.product_id)?.price);
                const unit = productUnit(o.product_id);
                const reserved = o.reserved_date ? new Date(o.reserved_date).toLocaleDateString() : "—";
                const draft = changing?.id === o.id ? changing : null;
                return (
                  <div key={o.id}>
                    <GridRow cols={WAIT_COLS} mobileCols={WAIT_COLS_SM} as="body">
                      <span style={{ minWidth: 0 }}>
                        {productName(o.product_id)}
                        <br />
                        <Link
                          to={`/store/orders?order=${o.id}`}
                          style={{ fontSize: 13 }}
                          aria-label={`Order ${o.id} details`}
                        >
                          order #{o.id}
                        </Link>
                        <span className="show-sm" style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                          reserved {reserved}
                        </span>
                      </span>
                      <span className="hide-sm" style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                        {reserved}
                      </span>
                      <span className="mono text-right">{quantityLabel(Number(o.quantity), unit)}</span>
                      <span className="mono text-right hide-sm">{value === null ? "—" : money(value)}</span>
                      <span style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="link-button mono"
                          disabled={busy}
                          aria-label={`Change order ${o.id}`}
                          onClick={() => {
                            setCancelling(null);
                            setChanging({ id: o.id, quantity: String(Number(o.quantity)) });
                            setError(null);
                          }}
                        >
                          change
                        </button>
                        <button
                          type="button"
                          className="link-button mono"
                          disabled={busy}
                          aria-label={`Cancel order ${o.id}`}
                          onClick={() => {
                            setChanging(null);
                            setCancelling(o.id);
                            setError(null);
                          }}
                        >
                          cancel
                        </button>
                      </span>
                    </GridRow>

                    {draft && (
                      <div className="pickup-row" role="group" aria-label={`Change order ${o.id}`}>
                        <label style={{ fontSize: 13 }}>
                          <div className="eyebrow">Quantity</div>
                          <select
                            className="order-select"
                            value={draft.quantity}
                            onChange={(e) => setChanging({ id: o.id, quantity: e.target.value })}
                          >
                            {changeChoices(o).map((q) => (
                              <option key={q} value={String(q)}>
                                {quantityLabel(q, unit)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <Button
                          variant="filled"
                          size="sm"
                          disabled={busy || Number(draft.quantity) === Number(o.quantity)}
                          onClick={() => void handleChange(o, Number(draft.quantity))}
                        >
                          {busy ? "Saving…" : "Save"}
                        </Button>
                        <Button size="sm" disabled={busy} onClick={() => setChanging(null)}>
                          Keep it
                        </Button>
                        <span style={{ fontSize: 13, color: "var(--ink-muted)", flexBasis: "100%" }}>
                          Up to {quantityLabel(changeChoices(o).at(-1) ?? Number(o.quantity), unit)}: what this order
                          holds plus what's unreserved on the shelf.
                        </span>
                      </div>
                    )}

                    {cancelling === o.id && (
                      <div className="pickup-row undo-row" role="group" aria-label={`Cancel order ${o.id}`}>
                        <div style={{ flexBasis: "100%", fontSize: 15 }}>
                          <strong style={{ fontWeight: 500 }}>
                            Cancel order #{o.id}, {quantityLabel(Number(o.quantity), unit)} of{" "}
                            {productName(o.product_id).toLowerCase()}?
                          </strong>{" "}
                          The stock held for it goes back on the shelf.
                        </div>
                        <Button variant="filled" size="sm" disabled={busy} onClick={() => void handleCancelOrder(o)}>
                          {busy ? "Cancelling…" : "Cancel order"}
                        </Button>
                        <Button size="sm" disabled={busy} onClick={() => setCancelling(null)}>
                          Keep it
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {/* ── the farm's jars ── */}
          {showJars && businessId !== null && (
            <section className="customer-jars" aria-label="Jars">
              <div className="customer-jars__head">
                <span className="serif" style={{ fontSize: 21 }}>
                  Jars
                </span>
                <InfoTip label="How the jar count works">
                  A pickup adds a jar for every half gallon of milk, unless it's a weekly pickup in their own jars.
                  Record a return when jars come back. Set the count when the number itself is wrong — a starting
                  count for jars they already had, or a miscount. Customers see their count in the shop but can't
                  change it.
                </InfoTip>
              </div>
              <p className="customer-jars__count">
                {jarsHeld > 0 ? (
                  <>
                    {customerName(customer)} has <strong>{jarWords(jarsHeld)}</strong> of yours.
                  </>
                ) : (
                  <>{customerName(customer)} has none of your jars.</>
                )}
              </p>

              <div className="customer-jars__forms">
                <div className="customer-jars__form">
                  <label style={{ fontSize: 13 }}>
                    <div className="eyebrow">Jars returned</div>
                    <input
                      className="order-select"
                      type="number"
                      min="1"
                      max={jarsHeld}
                      step="1"
                      inputMode="numeric"
                      value={jarsBack}
                      disabled={jarsHeld === 0}
                      onChange={(e) => setJarsBack(e.target.value)}
                      aria-label="Jars returned"
                    />
                  </label>
                  <Button
                    variant="filled"
                    size="sm"
                    disabled={busy || jarsBackProblem !== null}
                    onClick={() =>
                      void handleJars(
                        () => recordJarReturn(businessId, customer.id, Number(jarsBack)),
                        (left) => `${jarWords(Number(jarsBack))} recorded as returned — ${left} still out.`,
                      )
                    }
                  >
                    Record return
                  </Button>
                </div>
                <div className="customer-jars__form">
                  <label style={{ fontSize: 13 }}>
                    <div className="eyebrow">Or set the count to</div>
                    <input
                      className="order-select"
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      value={jarCount}
                      onChange={(e) => setJarCountDraft(e.target.value)}
                      aria-label="Set the jar count to"
                    />
                  </label>
                  <Button
                    size="sm"
                    disabled={busy || jarCountProblem !== null || Number(jarCount) === jarsHeld}
                    onClick={() =>
                      void handleJars(
                        () => setJarCount(businessId, customer.id, Number(jarCount)),
                        (left) => `Count set — ${customerName(customer)} has ${jarWords(left)} of yours.`,
                      )
                    }
                  >
                    Set count
                  </Button>
                </div>
              </div>
              {(jarsBack.trim() !== "" && jarsBackProblem) || (jarCount.trim() !== "" && jarCountProblem) ? (
                <p style={{ fontSize: 13, color: "var(--red)", marginTop: 8 }}>
                  {jarsBack.trim() !== "" && jarsBackProblem ? jarsBackProblem : jarCountProblem}
                </p>
              ) : null}

              {jarLines.length > 0 && (
                <button
                  type="button"
                  className="link-button customer-jars__more"
                  aria-expanded={showJarHistory}
                  onClick={() => setShowJarHistory((v) => !v)}
                >
                  {showJarHistory ? "Hide history" : `Show history (${jarLines.length})`}
                </button>
              )}
              {jarLines.length > 0 && showJarHistory && (
                <div style={{ marginTop: 8 }} role="group" aria-label="Jar history">
                  <TableFilter view={jarView} label="Filter jar history" noun="lines" />
                  <GridRow cols={JAR_COLS} mobileCols={JAR_COLS_SM} as="header">
                    <SortHeader view={jarView} col="what">What happened</SortHeader>
                    <SortHeader view={jarView} col="when" className="hide-sm">When</SortHeader>
                    <SortHeader view={jarView} col="jars" className="text-right">Jars</SortHeader>
                  </GridRow>
                  {jarView.rows.map((line) => (
                    <GridRow key={line.id} cols={JAR_COLS} mobileCols={JAR_COLS_SM} as="body">
                      <span style={{ minWidth: 0 }}>
                        {jarLineWords(line)}
                        <span className="show-sm" style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                          {new Date(line.at).toLocaleDateString()}
                        </span>
                      </span>
                      <span className="hide-sm mono" style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                        {new Date(line.at).toLocaleDateString()}
                      </span>
                      <span className="mono text-right">{line.change > 0 ? `+${line.change}` : line.change}</span>
                    </GridRow>
                  ))}
                  <NoMatches view={jarView} />
                </div>
              )}
            </section>
          )}

          {/* ── the pickup they make every week ── */}
          {businessId !== null && !isDeleted(customer) && (
            <CustomerWeeklyPickups
              businessId={businessId}
              customerId={customer.id}
              name={customerName(customer)}
              products={products}
              onSaved={setNote}
            />
          )}

          {/* ── what they've bought ── */}
          <div className="serif" style={{ fontSize: 21, margin: "32px 0 4px" }}>
            Purchase history
          </div>

          {past.length > 0 && <TableFilter view={historyView} label="Filter purchase history" noun="orders" />}
          <NoMatches view={historyView} />
          {past.length === 0 ? (
            <Callout>Nothing collected or cancelled yet.</Callout>
          ) : (
            days.map((day) => (
              <div className="customer-day" key={day.date}>
                <div className="customer-day__heading">
                  <span className="eyebrow">{dayLabel(day.date)}</span>
                  {day.total !== null && <span className="mono customer-day__total">{money(day.total)}</span>}
                </div>
                <GridRow cols={HIST_COLS} mobileCols={HIST_COLS_SM} as="header">
                  <SortHeader view={historyView} col="product">Product</SortHeader>
                  <SortHeader view={historyView} col="qty" className="text-right">Qty</SortHeader>
                  <SortHeader view={historyView} col="paid" className="hide-sm">Paid by</SortHeader>
                  <SortHeader view={historyView} col="total" className="text-right">Total</SortHeader>
                </GridRow>
                {day.orders.map((o) => {
                  const gap = outstanding(o);
                  return (
                    <GridRow
                      key={o.id}
                      cols={HIST_COLS}
                      mobileCols={HIST_COLS_SM}
                      as="body"
                      highlight={Boolean(o.cancelled_date)}
                    >
                      <span style={{ minWidth: 0 }}>{productName(o.product_id)}</span>
                      <span className="mono text-right">
                        {o.quantity} {productUnit(o.product_id)}
                      </span>
                      <span className="hide-sm" style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                        {o.cancelled_date ? "cancelled" : (o.payment_method ?? "—")}
                      </span>
                      <span className="mono text-right">
                        {o.cancelled_date ? "—" : o.total_cost === null ? "—" : money(Number(o.total_cost))}
                        {gap !== null && gap > 0 && (
                          <div style={{ fontSize: 12, color: "var(--red)" }}>{money(gap)} owed</div>
                        )}
                      </span>
                    </GridRow>
                  );
                })}
              </div>
            ))
          )}

          {/* ── taking them off the list ── */}
          <div className="customer-danger">
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              Remove
            </div>
            {orders.length > 0 ? (
              <>
                <p style={{ fontSize: 13, color: "var(--ink-muted)", marginBottom: 12 }}>
                  {customerName(customer)} has {orders.length} order{orders.length === 1 ? "" : "s"} on file, so
                  deleting them would take the books with them. Archiving keeps every order and takes them off the
                  active list.
                </p>
                <Button size="sm" disabled={busy} onClick={() => void handleArchive(!isArchived(customer))}>
                  {isArchived(customer) ? "Restore" : "Archive"}
                </Button>
              </>
            ) : (
              <>
                <p style={{ fontSize: 13, color: "var(--ink-muted)", marginBottom: 12 }}>
                  They've never ordered, so there's nothing to keep. Deleting removes them and their sign-in, so
                  the address can sign up fresh.
                </p>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <Button size="sm" disabled={busy} onClick={() => void handleArchive(!isArchived(customer))}>
                    {isArchived(customer) ? "Restore" : "Archive"}
                  </Button>
                  {confirmDelete ? (
                    <>
                      <Button variant="filled" size="sm" disabled={busy} onClick={() => void handleDelete()}>
                        {busy ? "Deleting…" : "Yes, delete"}
                      </Button>
                      <Button size="sm" onClick={() => setConfirmDelete(false)}>
                        Keep them
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" disabled={busy} onClick={() => setConfirmDelete(true)}>
                      Delete
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </OpsShell>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="customer-fact">
      <div className="eyebrow">{label}</div>
      <div style={{ fontSize: 15 }}>{value}</div>
    </div>
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const WAIT_COLS = "1fr 110px 100px 100px 120px";
const WAIT_COLS_SM = "1fr 84px 110px";

const HIST_COLS = "1fr 110px 110px 120px";
const HIST_COLS_SM = "1fr 84px 84px";

const JAR_COLS = "1fr 120px 70px";
const JAR_COLS_SM = "1fr 56px";

const EMPTY_ORDERS: RealOrder[] = [];
const EMPTY_PRODUCTS: ProductWithInventory[] = [];
const EMPTY_LINES: JarLine[] = [];
