import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { OpsShell, PageHeader } from "../components/shell/OpsShell";
import { Button, Callout, GridRow, NoMatches, SortHeader, StatTile, TableFilter, useTableView } from "../components/ui";
import {
  addTransaction,
  addTransactionType,
  deleteTransaction,
  counterpartyLabel,
  directionOf,
  fetchBooksData,
  summarise,
  typeMap,
  updateTransaction,
  type BooksData,
  type Direction,
  type RealTransaction,
} from "../lib/books-data";
import { accountsForBusiness, defaultAccountFor } from "../lib/books-report";
import { categoriesFor, fetchTaxCategories, type TaxCategory } from "../lib/tax";
import {
  attribute,
  byTransaction,
  fetchAttributions,
  fetchExpenseCategories,
  REVENUE_CATEGORIES,
  splitEvenly,
  unattribute,
  unattributed,
  validateAttribution,
  type Attribution,
  type ExpenseCategory,
} from "../lib/attribution";
import { fetchAnimals, type RealAnimal } from "../lib/herd";
import { useWorkspace } from "../lib/workspace";
import "./books-transactions.css";
import { todayLocal } from "../lib/local-time";

type Fetch = { state: "loading" } | { state: "error"; message: string } | { state: "ok"; data: BooksData };
type Save = { state: "idle" } | { state: "saving" } | { state: "saved" } | { state: "error"; message: string };

const todayIso = todayLocal;
const money = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A posted entry, as it is being corrected. */
interface EntryDraft {
  businessId: number | null;
  date: string;
  type: string;
  note: string;
  category: string;
  payer: string;
  account: string;
  amount: string;
}

const EMPTY_DRAFT: EntryDraft = {
  businessId: null, date: "", type: "expense", note: "",
  category: "", payer: "", account: "", amount: "",
};

const COLS = "96px 1fr 130px 110px 110px 110px 130px 110px";
/** Eight tracks need ~900px. On a phone a ledger line is a date, what it
 *  was, and how much — category, type, payer, account and what it was for
 *  are detail you open the entry for. */
const COLS_SM = "72px 1fr 88px";

export default function BooksTransactions() {
  // The business is chosen once, in the topbar, and every screen follows it —
  // rather than Books keeping a second selector that could disagree with it.
  const { business, farmId } = useWorkspace();
  const businessId = business?.id ?? null;
  const [result, setResult] = useState<Fetch>({ state: "loading" });

  // Attributing a transaction to the animals it was for. Migration 002 put
  // the link on herd.cost_entries and herd.revenue_entries and nothing has
  // written it until now.
  const [animals, setAnimals] = useState<RealAnimal[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<ExpenseCategory[]>([]);
  const [attributions, setAttributions] = useState<Attribution[]>([]);
  const [attributing, setAttributing] = useState<number | null>(null);
  const [attrRows, setAttrRows] = useState<{ animalId: string; amount: string }[]>([]);
  const [attrCategory, setAttrCategory] = useState("");
  const [attrRevenue, setAttrRevenue] = useState("other");
  const [attrBusy, setAttrBusy] = useState(false);
  const [attrError, setAttrError] = useState<string | null>(null);

  // Which business the *entry* is for. Defaults to the one you're viewing,
  // but an entry can be logged against any business you belong to — the
  // cheque book doesn't care which page you happened to be on.
  const [entryBusinessId, setEntryBusinessId] = useState<number | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [save, setSave] = useState<Save>({ state: "idle" });
  const [date, setDate] = useState(todayIso);
  const [type, setType] = useState("expense");
  const [category, setCategory] = useState("");
  const [note, setNote] = useState("");
  const [account, setAccount] = useState("");
  const [payer, setPayer] = useState("");
  const [amount, setAmount] = useState("");

  // The schedule vocabulary for this business type, used to suggest
  // categories that map to a line. Absent before migration 018, in which
  // case the field simply falls back to plain free text.
  const [taxCategories, setTaxCategories] = useState<TaxCategory[]>([]);

  /**
   * The entry open for correcting, and the draft of it.
   *
   * Held apart from the row so a half-typed amount is never what the table is
   * showing, and so Cancel is a matter of dropping the draft rather than
   * putting the old figures back.
   */
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<EntryDraft>(EMPTY_DRAFT);
  const [editSave, setEditSave] = useState<Save>({ state: "idle" });
  /** Deleting asks first, in place. Nothing else on this page destroys a row,
   *  and this one cannot be undone — the table keeps no `deleted_at`. */
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [showNewType, setShowNewType] = useState(false);
  const [newTypeLabel, setNewTypeLabel] = useState("");
  const [newTypeDirection, setNewTypeDirection] = useState<Exclude<Direction, "unknown">>("expense");
  const [typeSave, setTypeSave] = useState<Save>({ state: "idle" });

  const load = useCallback(async () => {
    const data = await fetchBooksData();
    setResult({ state: "ok", data });
    return data;
  }, []);

  useEffect(() => {
    let cancelled = false;
    load().catch(
      (err) => !cancelled && setResult({ state: "error", message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    fetchTaxCategories()
      .then((c) => !cancelled && setTaxCategories(c))
      // Suggestions are a convenience; the page must still work without them.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const data = result.state === "ok" ? result.data : null;
  const types = useMemo(() => typeMap(data?.types ?? []), [data?.types]);
  const rows: RealTransaction[] = data ? data.transactions.filter((t) => t.business_id === businessId) : [];
  const totals = summarise(rows, types);

  const refreshAttributions = useCallback(async (ids: number[]) => {
    setAttributions(await fetchAttributions(ids));
  }, []);

  // Only a business with a herd behind it can attribute anything. A rental's
  // transactions have no animals to point at, so the column stays out of the
  // way rather than showing a dash on every row.
  const canAttribute = Boolean(farmId);

  useEffect(() => {
    // Testing farmId rather than canAttribute: they mean the same thing, but
    // only one of them narrows the type.
    if (farmId === null) return;
    let cancelled = false;
    Promise.all([fetchAnimals(farmId), fetchExpenseCategories()])
      .then(([a, c]) => {
        if (cancelled) return;
        setAnimals(a);
        setExpenseCategories(c);
      })
      // The ledger still works without the herd; the column simply has
      // nothing to render.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [farmId]);

  const rowIds = rows.map((t) => t.id).join(",");
  useEffect(() => {
    if (!canAttribute || rowIds === "") {
      setAttributions([]);
      return;
    }
    let cancelled = false;
    fetchAttributions(rowIds.split(",").map(Number))
      .then((a) => !cancelled && setAttributions(a))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canAttribute, rowIds]);

  const attributionsByTx = useMemo(() => byTransaction(attributions), [attributions]);
  const animalById = useMemo(() => new Map(animals.map((a) => [a.id, a])), [animals]);
  const animalLabel = (id: string) => {
    const a = animalById.get(id);
    if (!a) return "unknown";
    return a.barn_name?.trim() || a.ear_tag;
  };

  // Sorting and filtering the ledger. Amount sorts by its signed value, so
  // the largest income and the largest expense sit at opposite ends.
  const view = useTableView(rows, [
    { key: "date", value: (t) => t.date },
    { key: "note", value: (t) => t.note ?? "" },
    { key: "category", value: (t) => t.category },
    { key: "type", value: (t) => types.get(t.type.trim())?.label ?? t.type },
    { key: "payer", value: (t) => t.payer },
    { key: "account", value: (t) => t.account },
    {
      key: "attributed",
      value: (t) => (attributionsByTx.get(t.id) ?? []).map((a) => animalLabel(a.animalId)).join(", "),
    },
    {
      key: "amount",
      value: (t) => {
        const d = directionOf(t, types);
        return d === "expense" ? -Math.abs(Number(t.amount)) : Math.abs(Number(t.amount));
      },
      text: (t) => String(t.amount),
    },
  ]);

  // The entry follows the page unless you deliberately point it elsewhere,
  // and switching business in the topbar resets it — otherwise a half-typed
  // farm entry would quietly stay attached to the farm after you'd moved on.
  useEffect(() => {
    setEntryBusinessId(businessId);
  }, [businessId]);

  const entryBusiness = data?.businesses.find((b) => b.id === entryBusinessId) ?? null;

  // Accounts belong to a business. This was `data.accounts[0]` across every
  // business — sorted by name that is the rental account, which is what put
  // "5553 N Lyd Check" on a farm entry.
  const accountOptions = useMemo(
    () => (data ? accountsForBusiness(data.accounts, data.transactions, entryBusinessId) : []),
    [data, entryBusinessId],
  );

  // Re-default whenever the entry's business changes, rather than leaving
  // the previous business's account sitting in the field.
  useEffect(() => {
    if (!data) return;
    setAccount(defaultAccountFor(data.accounts, data.transactions, entryBusinessId));
  }, [data, entryBusinessId]);

  // Keyed on the direction of the type being entered, so an expense form
  // doesn't offer income lines — and on the *entry's* business type, so
  // logging a rental expense offers Schedule E's categories, not the farm's.
  const direction = types.get(type.trim())?.direction;
  const categoryOptions =
    direction === "income" || direction === "expense"
      ? categoriesFor(taxCategories, entryBusiness?.type ?? "", direction)
      : [];

  // ── attributing ──
  const attrTx = rows.find((t) => t.id === attributing) ?? null;
  const attrDirection = attrTx ? directionOf(attrTx, types) : "unknown";
  const attrTotal = attrTx ? Math.abs(Number(attrTx.amount)) : 0;
  const attrProblem =
    attrTx && (attrDirection === "income" || attrDirection === "expense")
      ? validateAttribution({
          total: attrTotal,
          direction: attrDirection,
          rows: attrRows,
          categoryId: attrCategory,
          revenueCategory: attrRevenue,
        })
      : null;

  const openAttribute = (t: RealTransaction) => {
    setAttributing(t.id);
    setAttrError(null);
    // One empty row to start. The even split only becomes meaningful once
    // there's more than one animal, and pre-filling the whole amount against
    // a single animal you haven't chosen yet would be a guess.
    setAttrRows([{ animalId: "", amount: String(Math.abs(Number(t.amount)).toFixed(2)) }]);
    setAttrCategory(expenseCategories[0]?.id ?? "");
    setAttrRevenue("other");
  };

  /** Adding or removing an animal re-splits, because the previous amounts
   * were a split across a different number of them. */
  const resplit = (next: { animalId: string; amount: string }[]) => {
    const parts = splitEvenly(attrTotal, next.length);
    return next.map((r, i) => ({ ...r, amount: parts[i]?.toFixed(2) ?? "" }));
  };

  const handleAttribute = async () => {
    if (!attrTx || attrProblem || !farmId) return;
    if (attrDirection !== "income" && attrDirection !== "expense") return;
    setAttrBusy(true);
    setAttrError(null);
    try {
      await attribute({
        transactionId: attrTx.id,
        farmId,
        date: attrTx.date,
        direction: attrDirection,
        note: attrTx.note ?? "",
        categoryId: attrCategory,
        revenueCategory: attrRevenue,
        rows: attrRows,
      });
      await refreshAttributions(rows.map((t) => t.id));
      setAttributing(null);
    } catch (err) {
      setAttrError(err instanceof Error ? err.message : String(err));
    } finally {
      setAttrBusy(false);
    }
  };

  const handleUnattribute = async (row: Attribution) => {
    setAttrBusy(true);
    setAttrError(null);
    try {
      await unattribute(row);
      await refreshAttributions(rows.map((t) => t.id));
    } catch (err) {
      setAttrError(err instanceof Error ? err.message : String(err));
    } finally {
      setAttrBusy(false);
    }
  };

  const amountNum = Number(amount);
  const canSave =
    entryBusinessId !== null &&
    date !== "" &&
    payer.trim() !== "" &&
    amount.trim() !== "" &&
    !Number.isNaN(amountNum) &&
    amountNum !== 0;

  const handleSave = async () => {
    if (!canSave || entryBusinessId === null) return;
    setSave({ state: "saving" });
    try {
      await addTransaction({
        businessId: entryBusinessId,
        date,
        type,
        category: category.trim() || "Uncategorised",
        amount: Math.abs(amountNum),
        note: note.trim() || null,
        payer: payer.trim(),
        account: account.trim() || "",
      });
      setAmount("");
      setNote("");
      setCategory("");
      await load();
      setSave({ state: "saved" });
      setShowForm(false);
      setTimeout(() => setSave((s) => (s.state === "saved" ? { state: "idle" } : s)), 4000);
    } catch (err) {
      setSave({ state: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const openEdit = (t: RealTransaction) => {
    setEditing(t.id);
    setAttributing(null);
    setConfirmDelete(false);
    setEditSave({ state: "idle" });
    setDraft({
      businessId: t.business_id,
      date: t.date,
      type: t.type,
      note: t.note ?? "",
      category: t.category,
      payer: t.payer,
      account: t.account,
      // Shown positive, as it is entered: the type carries the direction, and
      // an amount that reads "-42" in the box would post as +42 anyway.
      amount: String(Math.abs(Number(t.amount))),
    });
  };

  const draftAmount = Number(draft.amount);
  const canSaveEdit =
    draft.businessId !== null &&
    draft.date !== "" &&
    draft.payer.trim() !== "" &&
    draft.amount.trim() !== "" &&
    !Number.isNaN(draftAmount) &&
    draftAmount !== 0;

  const handleUpdate = async () => {
    if (editing === null || !canSaveEdit || draft.businessId === null) return;
    setEditSave({ state: "saving" });
    try {
      await updateTransaction({
        id: editing,
        businessId: draft.businessId,
        date: draft.date,
        type: draft.type,
        category: draft.category.trim() || "Uncategorised",
        amount: Math.abs(draftAmount),
        note: draft.note.trim() || null,
        payer: draft.payer.trim(),
        account: draft.account.trim() || "",
      });
      const fresh = await load();
      await refreshAttributions(
        fresh.transactions.filter((t) => t.business_id === businessId).map((t) => t.id),
      );
      setEditing(null);
      setEditSave({ state: "idle" });
    } catch (err) {
      setEditSave({ state: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  /**
   * Delete the entry, and take its attributions off the animals first.
   *
   * The foreign key is `on delete set null`, so deleting the transaction on
   * its own would leave each animal carrying a cost with nothing tying it
   * back to a cheque — a figure on an animal's record that no page can
   * explain. Undone in that order so a failure part-way leaves the entry
   * still there to try again, rather than the reverse.
   */
  const handleDelete = async () => {
    if (editing === null) return;
    setEditSave({ state: "saving" });
    try {
      for (const a of attributionsByTx.get(editing) ?? []) await unattribute(a);
      await deleteTransaction(editing);
      const fresh = await load();
      await refreshAttributions(
        fresh.transactions.filter((t) => t.business_id === businessId).map((t) => t.id),
      );
      setEditing(null);
      setConfirmDelete(false);
      setEditSave({ state: "idle" });
    } catch (err) {
      setEditSave({ state: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleAddType = async () => {
    const label = newTypeLabel.trim();
    if (!label) return;
    setTypeSave({ state: "saving" });
    try {
      const created = await addTransactionType({
        code: label.toLowerCase().replace(/\s+/g, "_"),
        label,
        direction: newTypeDirection,
      });
      await load();
      setType(created.code);
      setNewTypeLabel("");
      setShowNewType(false);
      setTypeSave({ state: "idle" });
    } catch (err) {
      setTypeSave({ state: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <OpsShell>
      <PageHeader
        eyebrow={business ? `${business.name} · ${business.type}` : "Books"}
        title="Transactions"
        actions={
          <>
            <Button variant="filled" onClick={() => setShowForm((v) => !v)} disabled={!data || !businessId}>
              {showForm ? "Cancel" : "Add entry"}
            </Button>
          </>
        }
      />

      {result.state === "loading" && (
        <p style={{ fontSize: 14, color: "var(--ink-muted)", padding: "16px 8px" }}>Loading the books…</p>
      )}
      {result.state === "error" && (
        <p style={{ fontSize: 14, color: "var(--red)", padding: "16px 8px" }}>Couldn't load the books: {result.message}</p>
      )}

      {data && (
        <>
          <div className="stat-row">
            <StatTile value={money(totals.income)} label="Income" />
            <StatTile value={money(totals.expenses)} tone="red" label="Expenses" />
            <StatTile
              value={`${totals.net < 0 ? "−" : "+"}${money(Math.abs(totals.net))}`}
              label="Net"
              tone={totals.net < 0 ? "red" : "ink"}
            />
            {totals.neutral > 0 && <StatTile value={money(totals.neutral)} label="Transfers" />}
            <StatTile value={rows.length} label="Entries" />
          </div>

          {totals.unknownTypes.length > 0 && (
            <div style={{ margin: "16px 0" }}>
              <Callout>
                <strong style={{ fontWeight: 500 }}>{money(totals.unknown)} isn't counted above.</strong>{" "}
                <span className="mono">{totals.unknownTypes.join(", ")}</span>{" "}
                {totals.unknownTypes.length === 1 ? "isn't a known type" : "aren't known types"}, so there's no way
                to tell which direction {totals.unknownTypes.length === 1 ? "it moves" : "they move"} the books.
                Add {totals.unknownTypes.length === 1 ? "it" : "them"} under Add entry → New type.
              </Callout>
            </div>
          )}

          {showForm && (
            <div className="entry-form">
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                New entry
                {entryBusiness && entryBusiness.id !== businessId && " · for another business"}
              </div>
              <div className="entry-form__grid entry-form__grid--wide">
                {/* Which set of books this lands in. Defaults to the one
                    you're looking at; the picker is here because a cheque
                    written for the rental shouldn't need a page change to
                    record.

                    Labelled "Business for this entry" rather than
                    "Business": the topbar's switcher already owns that name,
                    and two controls sharing an accessible name on one page
                    is a real ambiguity for anyone navigating by label. */}
                <select
                  className="entry-form__field"
                  value={entryBusinessId ?? ""}
                  onChange={(e) => setEntryBusinessId(e.target.value === "" ? null : Number(e.target.value))}
                  aria-label="Business for this entry"
                >
                  {data.businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <input
                  className="entry-form__field mono"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  aria-label="Date"
                />
                <select
                  className="entry-form__field"
                  value={type}
                  onChange={(e) => {
                    if (e.target.value === "__new") setShowNewType(true);
                    else setType(e.target.value);
                  }}
                  aria-label="Type"
                >
                  {data.types
                    .filter((t) => t.active)
                    .map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  <option value="__new">+ New type…</option>
                </select>
                <input
                  className="entry-form__field"
                  placeholder="Description"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                {/* A datalist rather than a select: every category the
                    schedule knows is offered, so entries land on a line by
                    default, but a category nobody anticipated can still be
                    typed. Anything unmatched shows up on Books → Taxes as
                    unmapped rather than being silently lost. */}
                <input
                  className="entry-form__field"
                  placeholder="Category"
                  list="tax-category-options"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                />
                <datalist id="tax-category-options">
                  {categoryOptions.map((c) => (
                    <option key={c.id} value={c.label}>
                      {c.schedule_line ? `line ${c.schedule_line}` : ""}
                    </option>
                  ))}
                </datalist>
                <input
                  className="entry-form__field"
                  placeholder={counterpartyLabel(direction)}
                  value={payer}
                  onChange={(e) => setPayer(e.target.value)}
                  aria-label={counterpartyLabel(direction)}
                  required
                />
                {/* Only this business's accounts. Still a datalist rather
                    than a select so a new account name can be typed — but
                    the list no longer offers another business's. */}
                <input
                  className="entry-form__field"
                  placeholder="Account"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  list="ledger-accounts"
                />
                <datalist id="ledger-accounts">
                  {accountOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                <input
                  className="entry-form__field mono"
                  placeholder="Amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
                <button
                  className="entry-form__submit"
                  onClick={() => void handleSave()}
                  disabled={!canSave || save.state === "saving"}
                >
                  {save.state === "saving" ? "Saving…" : "Post entry"}
                </button>
              </div>
              <p style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 8 }}>
                Amount is entered positive; the type carries the direction. Who paid you, or who you paid, is
                required.
              </p>

              {showNewType && (
                <div className="new-type-row">
                  <div className="eyebrow" style={{ marginBottom: 8 }}>
                    New transaction type
                  </div>
                  {!data.typesTableExists ? (
                    <p style={{ fontSize: 13, color: "var(--ochre)" }}>
                      Types can't be added yet — <code>public.transaction_types</code> doesn't exist. Run{" "}
                      <code>docs/migrations/003-transaction-types-lookup.sql</code> first. Until then Income and
                      Expense are built in.
                    </p>
                  ) : (
                    <>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <input
                          className="entry-form__field"
                          placeholder="Name, e.g. Transfer"
                          value={newTypeLabel}
                          onChange={(e) => setNewTypeLabel(e.target.value)}
                          style={{ flex: 1, minWidth: 180 }}
                        />
                        <select
                          className="entry-form__field"
                          value={newTypeDirection}
                          onChange={(e) => setNewTypeDirection(e.target.value as Exclude<Direction, "unknown">)}
                          aria-label="Direction"
                        >
                          <option value="expense">Counts as an expense</option>
                          <option value="income">Counts as income</option>
                          <option value="neutral">Neither — excluded from Net</option>
                        </select>
                        <button
                          className="entry-form__submit"
                          onClick={() => void handleAddType()}
                          disabled={!newTypeLabel.trim() || typeSave.state === "saving"}
                        >
                          {typeSave.state === "saving" ? "Adding…" : "Add type"}
                        </button>
                        <Button size="sm" onClick={() => setShowNewType(false)}>
                          Cancel
                        </Button>
                      </div>
                      {typeSave.state === "error" && (
                        <p className="mono" style={{ fontSize: 13, color: "var(--red)", marginTop: 8 }}>
                          {typeSave.message}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {save.state === "saved" && (
            <p style={{ fontSize: 13, color: "var(--herd-green)", margin: "12px 0" }}>
              Posted — the table below is re-read from the database.
            </p>
          )}
          {save.state === "error" && (
            <div style={{ margin: "12px 0" }}>
              <p style={{ fontSize: 13, color: "var(--red)", marginBottom: 2 }}>Insert failed:</p>
              <p className="mono" style={{ fontSize: 13, color: "var(--red)" }}>
                {save.message}
              </p>
            </div>
          )}


          <TableFilter view={view} label="Filter transactions" noun="entries" />
          <GridRow cols={COLS} mobileCols={COLS_SM} as="header">
            <SortHeader view={view} col="date">Date</SortHeader>
            <SortHeader view={view} col="note">Description</SortHeader>
            <SortHeader view={view} col="category" className="hide-sm">Category</SortHeader>
            <SortHeader view={view} col="type" className="hide-sm">Type</SortHeader>
            <SortHeader view={view} col="payer" className="hide-sm">From / to</SortHeader>
            <SortHeader view={view} col="account" className="hide-sm">Account</SortHeader>
            <SortHeader view={view} col="attributed" className="hide-sm">Attributed to</SortHeader>
            <SortHeader view={view} col="amount" className="text-right">Amount</SortHeader>
          </GridRow>

          {view.rows.map((t) => {
            const direction = directionOf(t, types);
            const sign = direction === "income" ? "+" : direction === "expense" ? "−" : "";
            const label = types.get(t.type.trim())?.label ?? t.type ?? "(blank)";
            const mine = attributionsByTx.get(t.id) ?? [];
            return (
              <div key={t.id}>
              <GridRow cols={COLS} mobileCols={COLS_SM} as="body" className="mono">
                <span>{t.date}</span>
                {/* The way into the entry. The columns this row hides on a
                    phone — category, type, payer, account — have always been
                    "detail you open the entry for"; this is where opening it
                    lives, and correcting it is the same panel. */}
                <span style={{ fontFamily: "var(--font-sans)" }}>
                  <button
                    type="button"
                    className="link-button tx-open"
                    aria-expanded={editing === t.id}
                    onClick={() => (editing === t.id ? setEditing(null) : openEdit(t))}
                  >
                    {t.note || "(no description)"}
                  </button>
                </span>
                <span className="hide-sm">{t.category}</span>
                <span
                  className="hide-sm"
                  style={{ color: direction === "unknown" ? "var(--ochre)" : "var(--ink-muted)" }}
                >
                  {label}
                  {direction === "unknown" && " ?"}
                </span>
                <span className="hide-sm" style={{ color: "var(--ink-muted)" }}>{t.payer || "—"}</span>
                <span className="hide-sm" style={{ color: "var(--ink-muted)" }}>{t.account || "—"}</span>
                <span className="hide-sm attributed-cell">
                  {mine.length > 0 ? (
                    <button type="button" className="link-button mono" onClick={() => openAttribute(t)}>
                      {mine.map((a) => animalLabel(a.animalId)).join(", ")}
                    </button>
                  ) : t.order_id ? (
                    // A store sale is already credited to the animals that
                    // gave it, when it's collected. Attributing it here too
                    // would count it twice on the cow.
                    <span style={{ color: "var(--ink-faint)" }} title="Credited to the animals when the order was collected">
                      by the order
                    </span>
                  ) : canAttribute && (direction === "income" || direction === "expense") ? (
                    <button
                      type="button"
                      className="link-button mono"
                      style={{ color: "var(--ink-faint)" }}
                      onClick={() => openAttribute(t)}
                    >
                      attribute
                    </button>
                  ) : (
                    <span style={{ color: "var(--ink-faint)" }}>—</span>
                  )}
                </span>
                <span
                  className="text-right"
                  style={{
                    fontWeight: 500,
                    color:
                      direction === "expense" ? "var(--red)" : direction === "unknown" ? "var(--ochre)" : undefined,
                  }}
                >
                  {sign}
                  {money(Math.abs(Number(t.amount)))}
                </span>
              </GridRow>

              {editing === t.id && t.order_id && (
                <div className="entry-form tx-edit tx-store">
                  <div className="eyebrow" style={{ marginBottom: 8 }}>
                    From the store · order #{t.order_id}
                  </div>
                  <p className="tx-store__text">
                    Posted when the order was collected and paid. Change the amount or how it was paid, or undo
                    the pickup, on <Link to="/store/orders">Orders</Link>, and this entry follows. It can't be edited
                    or deleted here, so the books and the store always agree.
                  </p>
                  <div className="tx-edit__actions">
                    <Button onClick={() => setEditing(null)}>
                      Close
                    </Button>
                  </div>
                </div>
              )}

              {editing === t.id && !t.order_id && (
                <EditPanel
                  draft={draft}
                  setDraft={setDraft}
                  businesses={data.businesses}
                  types={data.types}
                  accounts={data.accounts}
                  transactions={data.transactions}
                  taxCategories={taxCategories}
                  typeMapping={types}
                  attributed={(attributionsByTx.get(t.id) ?? []).reduce((n, a) => n + a.amount, 0)}
                  attributedCount={(attributionsByTx.get(t.id) ?? []).length}
                  canSave={canSaveEdit}
                  save={editSave}
                  confirmDelete={confirmDelete}
                  setConfirmDelete={setConfirmDelete}
                  onSave={() => void handleUpdate()}
                  onDelete={() => void handleDelete()}
                  onCancel={() => setEditing(null)}
                />
              )}

              {attributing === t.id && (
                <div className="attribute-panel">
                  <div className="eyebrow" style={{ marginBottom: 8 }}>
                    Who was this for? · {money(attrTotal)}
                  </div>

                  {mine.length > 0 && (
                    <div className="attribute-existing">
                      {mine.map((a) => (
                        <div className="attribute-existing__row" key={a.id}>
                          <span>{animalLabel(a.animalId)}</span>
                          <span className="mono">{money(a.amount)}</span>
                          <button
                            type="button"
                            className="link-button mono"
                            disabled={attrBusy}
                            onClick={() => void handleUnattribute(a)}
                          >
                            remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {attrRows.map((r, i) => (
                    <div className="attribute-row" key={i}>
                      <select
                        className="order-select"
                        value={r.animalId}
                        aria-label={`Animal ${i + 1}`}
                        onChange={(e) =>
                          setAttrRows((prev) =>
                            prev.map((x, j) => (j === i ? { ...x, animalId: e.target.value } : x)),
                          )
                        }
                      >
                        <option value="">Pick an animal…</option>
                        {animals.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.barn_name?.trim() || a.ear_tag}
                          </option>
                        ))}
                      </select>
                      <input
                        className="order-select"
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={r.amount}
                        aria-label={`Amount ${i + 1}`}
                        onChange={(e) =>
                          setAttrRows((prev) => prev.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))
                        }
                      />
                      <button
                        type="button"
                        className="link-button mono"
                        onClick={() => setAttrRows((prev) => resplit(prev.filter((_, j) => j !== i)))}
                      >
                        remove
                      </button>
                    </div>
                  ))}

                  <button
                    type="button"
                    className="link-button mono"
                    style={{ marginBottom: 12 }}
                    onClick={() => setAttrRows((prev) => resplit([...prev, { animalId: "", amount: "" }]))}
                  >
                    + another animal (splits evenly)
                  </button>

                  <div className="attribute-row">
                    {attrDirection === "expense" ? (
                      <select
                        className="order-select"
                        value={attrCategory}
                        aria-label="Expense category"
                        onChange={(e) => setAttrCategory(e.target.value)}
                      >
                        <option value="">Pick a category…</option>
                        {expenseCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <select
                        className="order-select"
                        value={attrRevenue}
                        aria-label="Income category"
                        onChange={(e) => setAttrRevenue(e.target.value)}
                      >
                        {REVENUE_CATEGORIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <span />
                    <span />
                  </div>

                  <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                    <Button
                      variant="filled"
                      size="sm"
                      disabled={attrBusy || attrProblem !== null}
                      onClick={() => void handleAttribute()}
                    >
                      {attrBusy ? "Saving…" : "Attribute"}
                    </Button>
                    <Button size="sm" onClick={() => setAttributing(null)}>
                      Close
                    </Button>
                    <span style={{ fontSize: 13, color: attrProblem ? "var(--red)" : "var(--ink-muted)" }}>
                      {attrProblem ??
                        (unattributed(attrTotal, attrRows) > 0
                          ? `${money(unattributed(attrTotal, attrRows))} of this transaction stays unattributed, which is allowed.`
                          : "The whole transaction is accounted for.")}
                    </span>
                  </div>

                  {attrError && (
                    <p className="mono" style={{ fontSize: 13, color: "var(--red)", marginTop: 8 }}>
                      {attrError}
                    </p>
                  )}
                </div>
              )}
              </div>
            );
          })}

          <NoMatches view={view} />
          {rows.length === 0 && (
            <p style={{ fontSize: 14, color: "var(--ink-muted)", padding: "16px 8px" }}>
              No transactions recorded for {business?.name ?? "this business"}.
            </p>
          )}
        </>
      )}
    </OpsShell>
  );
}

/**
 * One posted entry, open for correcting.
 *
 * The same eight fields the entry was made with, because a correction that
 * cannot reach a field is a correction you end up making by deleting and
 * re-typing. The business is among them: an entry logged against the farm
 * that belonged to the rental is one of the likelier things to be fixing.
 *
 * Its own datalist ids. The add form's lists are keyed to *its* business and
 * direction, and two lists under one id is not something the browser resolves
 * in your favour.
 */
function EditPanel({
  draft,
  setDraft,
  businesses,
  types,
  accounts,
  transactions,
  taxCategories,
  typeMapping,
  attributed,
  attributedCount,
  canSave,
  save,
  confirmDelete,
  setConfirmDelete,
  onSave,
  onDelete,
  onCancel,
}: {
  draft: EntryDraft;
  setDraft: (f: (d: EntryDraft) => EntryDraft) => void;
  businesses: BooksData["businesses"];
  types: BooksData["types"];
  accounts: BooksData["accounts"];
  transactions: BooksData["transactions"];
  taxCategories: TaxCategory[];
  typeMapping: ReturnType<typeof typeMap>;
  attributed: number;
  attributedCount: number;
  canSave: boolean;
  save: Save;
  confirmDelete: boolean;
  setConfirmDelete: (v: boolean) => void;
  onSave: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const set = <K extends keyof EntryDraft>(k: K, v: EntryDraft[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const business = businesses.find((b) => b.id === draft.businessId) ?? null;
  const direction = typeMapping.get(draft.type.trim())?.direction;
  const categoryOptions =
    direction === "income" || direction === "expense"
      ? categoriesFor(taxCategories, business?.type ?? "", direction)
      : [];
  const accountOptions = accountsForBusiness(accounts, transactions, draft.businessId);

  // Attributions were split against the old figure. Dropping the entry below
  // what is already on the animals does not fail — nothing enforces it — so
  // the page is the only thing that will ever mention it.
  const amount = Math.abs(Number(draft.amount));
  const overAttributed =
    attributedCount > 0 && Number.isFinite(amount) && amount > 0 && attributed > amount;

  return (
    <div className="entry-form tx-edit">
      <div className="eyebrow" style={{ marginBottom: 10 }}>
        Correcting this entry
      </div>
      <div className="entry-form__grid entry-form__grid--wide">
        <select
          className="entry-form__field"
          value={draft.businessId ?? ""}
          onChange={(e) => set("businessId", e.target.value === "" ? null : Number(e.target.value))}
          aria-label="Edit business"
        >
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
        <input
          className="entry-form__field mono"
          type="date"
          value={draft.date}
          onChange={(e) => set("date", e.target.value)}
          aria-label="Edit date"
        />
        <select
          className="entry-form__field"
          value={draft.type}
          onChange={(e) => set("type", e.target.value)}
          aria-label="Edit type"
        >
          {/* An inactive type still shows when the entry already carries it —
              otherwise opening an old entry would silently re-file it under
              whatever happened to be first in the list. */}
          {types
            .filter((t) => t.active || t.code === draft.type)
            .map((t) => (
              <option key={t.code} value={t.code}>{t.label}</option>
            ))}
        </select>
        <input
          className="entry-form__field"
          placeholder="Description"
          value={draft.note}
          onChange={(e) => set("note", e.target.value)}
          aria-label="Edit description"
        />
        <input
          className="entry-form__field"
          placeholder="Category"
          list="edit-tax-category-options"
          value={draft.category}
          onChange={(e) => set("category", e.target.value)}
          aria-label="Edit category"
        />
        <datalist id="edit-tax-category-options">
          {categoryOptions.map((c) => (
            <option key={c.id} value={c.label}>
              {c.schedule_line ? `line ${c.schedule_line}` : ""}
            </option>
          ))}
        </datalist>
        <input
          className="entry-form__field"
          placeholder={counterpartyLabel(direction)}
          value={draft.payer}
          onChange={(e) => set("payer", e.target.value)}
          aria-label={`Edit ${counterpartyLabel(direction).toLowerCase()}`}
          required
        />
        <input
          className="entry-form__field"
          placeholder="Account"
          list="edit-ledger-accounts"
          value={draft.account}
          onChange={(e) => set("account", e.target.value)}
          aria-label="Edit account"
        />
        <datalist id="edit-ledger-accounts">
          {accountOptions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <input
          className="entry-form__field mono"
          placeholder="Amount"
          inputMode="decimal"
          value={draft.amount}
          onChange={(e) => set("amount", e.target.value)}
          aria-label="Edit amount"
        />
        <button
          className="entry-form__submit"
          onClick={onSave}
          disabled={!canSave || save.state === "saving"}
        >
          {save.state === "saving" ? "Saving…" : "Save changes"}
        </button>
      </div>

      {overAttributed && (
        <p className="tx-edit__warn">
          {money(attributed)} of this entry is already attributed to{" "}
          {attributedCount === 1 ? "an animal" : `${attributedCount} animals`}, which is more than
          the {money(amount)} you are saving it as. Nothing stops the save — the split just no
          longer adds up, and the animals keep the older figures until you change them.
        </p>
      )}

      <div className="tx-edit__actions">
        <Button size="sm" onClick={onCancel} disabled={save.state === "saving"}>
          Cancel
        </Button>

        {confirmDelete ? (
          <>
            {/* The note first and the destructive button last, hard right.
                Asking the question puts "Yes, delete it" on the screen, and
                it must not land where the hand was already going for Cancel. */}
            <span className="tx-edit__note">
              Gone for good — this table keeps no history of deleted entries.
              {attributedCount > 0 &&
                ` The ${attributedCount === 1 ? "attribution" : `${attributedCount} attributions`} on ${
                  attributedCount === 1 ? "an animal" : "animals"
                } comes off too, so nothing is left carrying a cost with no cheque behind it.`}
            </span>
            <Button size="sm" onClick={() => setConfirmDelete(false)} disabled={save.state === "saving"}>
              Keep it
            </Button>
            <Button
              size="sm"
              variant="filled"
              className="tx-edit__confirm"
              disabled={save.state === "saving"}
              onClick={onDelete}
            >
              {save.state === "saving" ? "Deleting…" : "Yes, delete it"}
            </Button>
          </>
        ) : (
          <button type="button" className="link-button tx-edit__delete" onClick={() => setConfirmDelete(true)}>
            Delete this entry
          </button>
        )}
      </div>

      {save.state === "error" && (
        <p className="mono" style={{ fontSize: 13, color: "var(--red)", marginTop: 8 }}>
          {save.message}
        </p>
      )}
    </div>
  );
}
