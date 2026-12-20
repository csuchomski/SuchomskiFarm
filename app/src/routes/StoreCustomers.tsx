import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { OpsShell, PageHeader } from "../components/shell/OpsShell";
import { Pill, Button, StatTile, GridRow, Callout, SaveToast, NoMatches, SortHeader, TableFilter, useTableView } from "../components/ui";
import {
  byCustomer,
  customerName,
  fetchCustomers,
  fetchOrders,
  type Customer,
  type RealOrder,
} from "../lib/orders";
import { addCustomer, hasLogin, isArchived, isDeleted, validateCustomer } from "../lib/customers";
import { fetchJarBalances, jarWords } from "../lib/jars";
import { approvedNote, decideStoreAccess, fetchStoreAccess, type AccessRow } from "../lib/store-access";
import { agoInWords } from "../lib/store-alerts";
import { useWorkspace } from "../lib/workspace";
import { ShopLink } from "../components/shell/ShopLink";
import "./store-orders.css";
import "./store-customer.css";
import { formatPhone } from "../lib/phone";

/**
 * Who buys, how much, and when they last came.
 *
 * Everyone with a profile is listed, including the farmer — they place
 * orders for themselves and four of the nine on file are theirs, so
 * filtering to role 'buyer' would hide the most frequent customer.
 */

const money = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      orders: RealOrder[];
      customers: Customer[];
      jars: Map<string, number>;
      /** Who has asked to shop here, and where each stands (082). */
      access: Map<string, AccessRow>;
    };

const COLS = "1fr 110px 90px 110px 110px";
const COLS_SM = "1fr 84px 84px";

export default function StoreCustomers() {
  const { business } = useWorkspace();
  const businessId = business?.id ?? null;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  // Archived customers are off the list rather than gone. Kept behind a
  // toggle instead of a separate page: the reason to look for one is almost
  // always to put them back.
  const [showArchived, setShowArchived] = useState(false);

  // Adding someone who buys at the gate. They get no login — see
  // docs/migrations/026-customers-without-logins.sql for why that needed a
  // foreign key removed rather than a form.
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ first_name: "", last_name: "", email: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (businessId === null) {
      setLoad({ state: "ok", orders: [], customers: [], jars: new Map(), access: new Map() });
      return;
    }
    const [orders, customers, jars, access] = await Promise.all([
      fetchOrders(businessId),
      fetchCustomers(businessId),
      fetchJarBalances(businessId),
      fetchStoreAccess(businessId),
    ]);
    setLoad({ state: "ok", orders, customers, jars, access });
  }, [businessId]);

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
  // How many of the farm's jars each customer has. Only counts above zero
  // are shown: the point of the list is who to ask.
  const jars = load.state === "ok" ? load.jars : EMPTY_JARS;
  const jarsOut = [...jars.values()].reduce((s, n) => s + Math.max(0, n), 0);
  const access = load.state === "ok" ? load.access : EMPTY_ACCESS;
  const statusOf = (c: Customer) => access.get(c.id)?.status;
  // New accounts waiting for the farm to let them into the store: above
  // everything else, oldest first, and not in the list below until decided.
  const waiting = customers
    .filter((c) => statusOf(c) === "pending")
    .sort((a, b) => access.get(a.id)!.requestedAt.localeCompare(access.get(b.id)!.requestedAt));
  const isDeclined = (c: Customer) => statusOf(c) === "declined";
  const isHidden = (c: Customer) => isArchived(c) || isDeleted(c) || isDeclined(c);

  const summaries = useMemo(() => byCustomer(orders), [orders]);
  const byId = useMemo(() => new Map(summaries.map((s) => [s.customerId, s])), [summaries]);

  // Everyone with a profile, ordered by spend — then the people who have
  // never ordered, so a new signup is visible rather than absent.
  const rows = useMemo(
    () =>
      customers
        .filter((c) => statusOf(c) !== "pending")
        .filter((c) => showArchived || !isHidden(c))
        .sort((a, b) => {
          const sa = byId.get(a.id);
          const sb = byId.get(b.id);
          return (sb?.spent ?? -1) - (sa?.spent ?? -1) || customerName(a).localeCompare(customerName(b));
        }),
    [customers, byId, showArchived, access],
  );
  const view = useTableView(rows, [
    { key: "name", value: (c) => customerName(c), text: (c) => `${customerName(c)} ${c.email ?? ""} ${c.phone ?? ""} ${formatPhone(c.phone)}` },
    { key: "role", value: (c) => c.role },
    { key: "orders", value: (c) => byId.get(c.id)?.orders ?? 0 },
    { key: "spent", value: (c) => byId.get(c.id)?.spent ?? 0 },
    { key: "last", value: (c) => byId.get(c.id)?.lastOrder ?? null },
  ]);

  // Archived by the farm, deleted by themselves, or not let into the store:
  // all kept, all off the active list, behind the one toggle, which names
  // whichever of them there are.
  const archivedCount = customers.filter(isHidden).length;
  const hiddenWord = orList(
    [
      customers.some(isArchived) && "archived",
      customers.some(isDeleted) && "deleted",
      customers.some(isDeclined) && "declined",
    ].filter((w): w is string => Boolean(w)),
  );

  const [deciding, setDeciding] = useState<string | null>(null);
  const decide = async (c: Customer, status: "approved" | "declined") => {
    if (businessId === null) return;
    setDeciding(c.id);
    setError(null);
    try {
      const decided = await decideStoreAccess(businessId, c.id, status);
      await refresh();
      setNote(
        status === "approved"
          ? approvedNote(customerName(c), decided)
          : `${customerName(c)} won't be able to order. You can approve them later from their page.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeciding(null);
    }
  };

  const spending = summaries.reduce((s, r) => s + r.spent, 0);
  const buyers = summaries.filter((s) => s.orders > 0).length;

  return (
    <OpsShell searchPlaceholder="A customer…">
      <PageHeader
        eyebrow={business ? `${business.name} · store` : "Store"}
        title="Customers"
        actions={
          <Button
            variant="filled"
            disabled={load.state !== "ok"}
            onClick={() => {
              setAdding((v) => !v);
              setDraft({ first_name: "", last_name: "", email: "", phone: "" });
              setError(null);
              setNote(null);
            }}
          >
            {adding ? "Cancel" : "New customer"}
          </Button>
        }
      />

      {load.state === "loading" && (
        <p style={{ fontSize: 14, color: "var(--ink-muted)", padding: "16px 8px" }}>Loading…</p>
      )}
      {load.state === "error" && (
        <p style={{ fontSize: 14, color: "var(--red)", padding: "16px 8px" }}>Couldn't load customers: {load.message}</p>
      )}

      {load.state === "ok" && (
        <>
          <div className="stat-row">
            <StatTile value={customers.length || "—"} label="Accounts" />
            <StatTile value={buyers || "—"} label="Have ordered" />
            <StatTile value={spending ? money(Math.round(spending * 100) / 100) : "—"} label="Lifetime takings" />
            <StatTile value={summaries.reduce((s, r) => s + r.openOrders, 0) || "—"} label="Open orders" />
            <StatTile value={jarsOut || "—"} label="Jars out" />
          </div>

          {error && <p style={{ fontSize: 13, color: "var(--red)", padding: "12px 0" }}>{error}</p>}
          <SaveToast note={note} onDone={() => setNote(null)} />

          {waiting.length > 0 && (
            <section className="customer-approvals" aria-label="Waiting for your approval">
              <div className="eyebrow" style={{ marginBottom: 8 }}>
                Waiting for your approval · {waiting.length}
              </div>
              {waiting.map((c) => {
                const shown = customerName(c);
                const contact = [shown === c.email ? null : c.email, formatPhone(c.phone)].filter(Boolean).join(" · ");
                return (
                  <div className="customer-approvals__row" key={c.id}>
                    <div style={{ minWidth: 0 }}>
                      <Link className="serif customer-link" style={{ fontSize: 17 }} to={`/store/customers/${c.id}`}>
                        {shown}
                      </Link>
                      <div style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                        {[contact, `signed up ${agoInWords(access.get(c.id)!.requestedAt)}`].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div className="customer-approvals__acts">
                      <Button
                        variant="filled"
                        size="sm"
                        disabled={deciding !== null}
                        aria-label={`Approve ${shown}`}
                        onClick={() => void decide(c, "approved")}
                      >
                        {deciding === c.id ? "Saving…" : "Approve"}
                      </Button>
                      <Button
                        size="sm"
                        disabled={deciding !== null}
                        aria-label={`Decline ${shown}`}
                        onClick={() => void decide(c, "declined")}
                      >
                        Decline
                      </Button>
                    </div>
                  </div>
                );
              })}
              <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "8px 0 0" }}>
                New accounts can't order until you approve them. They see a note saying so when they sign in.
              </p>
            </section>
          )}

          {adding && (
            <div className="order-form">
              <div className="eyebrow" style={{ marginBottom: 8 }}>
                Someone who buys at the farm
              </div>
              <div className="order-form__fields">
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">First name</div>
                  <input
                    className="order-select"
                    value={draft.first_name}
                    aria-label="First name"
                    onChange={(e) => setDraft((d) => ({ ...d, first_name: e.target.value }))}
                  />
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Last name</div>
                  <input
                    className="order-select"
                    value={draft.last_name}
                    aria-label="Last name"
                    onChange={(e) => setDraft((d) => ({ ...d, last_name: e.target.value }))}
                  />
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Email (optional)</div>
                  <input
                    className="order-select"
                    value={draft.email}
                    aria-label="Email"
                    onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))}
                  />
                </label>
                <label style={{ fontSize: 13 }}>
                  <div className="eyebrow">Phone (optional)</div>
                  <input
                    className="order-select"
                    value={draft.phone}
                    aria-label="Phone"
                    onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))}
                  />
                </label>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                <Button
                  variant="filled"
                  size="sm"
                  disabled={busy || businessId === null || validateCustomer(draft) !== null}
                  onClick={() => {
                    setBusy(true);
                    setError(null);
                    addCustomer(businessId!, draft)
                      .then(async () => {
                        await refresh();
                        setAdding(false);
                        setNote(`Added ${`${draft.first_name} ${draft.last_name}`.trim() || draft.email}.`);
                      })
                      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                      .finally(() => setBusy(false));
                  }}
                >
                  {busy ? "Adding…" : "Add customer"}
                </Button>
                {validateCustomer(draft) && (
                  <span style={{ fontSize: 13, color: "var(--red)" }}>{validateCustomer(draft)}</span>
                )}
              </div>
              <p style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 12 }}>
                They won't be able to sign in — this is a name to reserve and record orders against, not an account.
                Someone who wants the shop signs up there themselves.
              </p>
            </div>
          )}

          {customers.length === 0 && !adding ? (
            <Callout>
              No customer accounts yet. Someone signing up through the <ShopLink>shop</ShopLink> appears here.
            </Callout>
          ) : (
            <>
              {archivedCount > 0 && (
                <div style={{ display: "flex", justifyContent: "flex-end", padding: "0 0 8px" }}>
                  <button type="button" className="link-button mono" onClick={() => setShowArchived((v) => !v)}>
                    {showArchived ? `hide ${hiddenWord}` : `show ${archivedCount} ${hiddenWord}`}
                  </button>
                </div>
              )}

              <TableFilter view={view} label="Filter customers" placeholder="Filter by name, email, phone…" noun="customers" />
              <GridRow cols={COLS} mobileCols={COLS_SM} as="header">
                <SortHeader view={view} col="name">Customer</SortHeader>
                <SortHeader view={view} col="role" className="hide-sm">Role</SortHeader>
                <SortHeader view={view} col="orders" className="text-right">Orders</SortHeader>
                <SortHeader view={view} col="spent" className="text-right">Spent</SortHeader>
                <SortHeader view={view} col="last" className="text-right hide-sm">Last order</SortHeader>
              </GridRow>

              {view.rows.map((c) => {
                const s = byId.get(c.id);
                const shown = customerName(c);
                // For a customer with no name the heading is already their
                // email, so repeating it underneath just prints it twice.
                const contact = [shown === c.email ? null : c.email, formatPhone(c.phone)].filter(Boolean).join(" · ");
                return (
                  <GridRow key={c.id} cols={COLS} mobileCols={COLS_SM} as="body" highlight={!s}>
                    <span style={{ minWidth: 0 }}>
                      <Link className="serif customer-link" style={{ fontSize: 17 }} to={`/store/customers/${c.id}`}>
                        {shown}
                      </Link>
                      {isArchived(c) && (
                        <>
                          {" "}
                          <Pill variant="outline">archived</Pill>
                        </>
                      )}
                      {isDeleted(c) && (
                        <>
                          {" "}
                          <Pill variant="outline">deleted account</Pill>
                        </>
                      )}
                      {isDeclined(c) && (
                        <>
                          {" "}
                          <Pill variant="outline">declined</Pill>
                        </>
                      )}
                      {!hasLogin(c) && (
                        <>
                          {" "}
                          <Pill variant="outline">no login</Pill>
                        </>
                      )}
                      {(jars.get(c.id) ?? 0) > 0 && (
                        <>
                          {" "}
                          <Pill variant="outline-ochre">has {jarWords(jars.get(c.id)!)}</Pill>
                        </>
                      )}
                      <br />
                      <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                        {contact || `${c.role} · no other contact details`}
                      </span>
                    </span>
                    <span className="hide-sm">
                      <Pill variant={c.role === "farmer" ? "outline-green" : "outline"}>{c.role}</Pill>
                    </span>
                    <span className="mono text-right">
                      {s ? s.orders : "—"}
                      {s && s.openOrders > 0 && (
                        <span style={{ fontSize: 12, color: "var(--ink-muted)" }}> ({s.openOrders} open)</span>
                      )}
                    </span>
                    <span className="mono text-right">{s && s.spent > 0 ? money(s.spent) : "—"}</span>
                    <span className="mono text-right hide-sm" style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                      {s?.lastOrder ?? "never"}
                    </span>
                  </GridRow>
                );
              })}
              <NoMatches view={view} />

              <p style={{ fontSize: 13, color: "var(--ink-muted)", paddingTop: 16 }}>
                Click a name to see everything they've bought, edit their details, or take them off the list. Spend
                counts what was actually paid, so an order collected without payment shows as an order but not as
                takings. Manage the orders themselves on <Link to="/store/orders">Orders</Link>.
              </p>
            </>
          )}
        </>
      )}
    </OpsShell>
  );
}

const EMPTY_ORDERS: RealOrder[] = [];
const EMPTY_CUSTOMERS: Customer[] = [];
const EMPTY_JARS = new Map<string, number>();
const EMPTY_ACCESS = new Map<string, AccessRow>();

/** "archived", "archived or deleted", "archived, deleted or declined". */
function orList(words: string[]): string {
  if (words.length <= 1) return words[0] ?? "archived";
  return `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;
}
