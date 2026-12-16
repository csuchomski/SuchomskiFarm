import { supabase } from "./supabase";

/**
 * Real-data access for Books. The ledger lives in the `public` schema and is
 * scoped by business, not by farm — see docs/books-herd-link.md.
 *
 * "Attributed to" lives in lib/attribution.ts rather than here — the link
 * runs the other way, from herd.cost_entries and herd.revenue_entries back
 * to a ledger transaction, so it's a herd-schema read and not a books one.
 */

export interface RealBusiness {
  id: number;
  name: string;
  type: string;
}

export interface RealLedgerAccount {
  id: number;
  name: string;
  opening_balance: number;
  business_id: number | null;
}

export interface RealTransaction {
  id: number;
  business_id: number;
  date: string;
  type: string;
  category: string;
  amount: number;
  note: string | null;
  payer: string;
  account: string;
  /** The store order this income line was posted from (migration 084). The
   * order is where it changes; the books show it and leave it alone. Absent
   * on entries made in the books, and before 084. */
  order_id?: number | null;
}

export interface BooksData {
  businesses: RealBusiness[];
  accounts: RealLedgerAccount[];
  transactions: RealTransaction[];
  types: TransactionType[];
  /** False when public.transaction_types doesn't exist yet — migration 003
   * hasn't run, and FALLBACK_TYPES is standing in. */
  typesTableExists: boolean;
}

export async function fetchBooksData(): Promise<BooksData> {
  const [businessesRes, accountsRes, transactionsRes, typesRes] = await Promise.all([
    supabase.from("businesses").select("id, name, type").order("name"),
    supabase.from("ledger_accounts").select("id, name, opening_balance, business_id").order("name"),
    supabase
      .from("ledger_transactions")
      .select("id, business_id, date, type, category, amount, note, payer, account, order_id")
      .order("date", { ascending: false }),
    supabase.from("transaction_types").select("code, label, direction, active, sort_order").order("sort_order"),
  ]);

  for (const [label, res] of [
    ["businesses", businessesRes],
    ["ledger_accounts", accountsRes],
    ["ledger_transactions", transactionsRes],
  ] as const) {
    if (res.error) throw new Error(`${label}: ${res.error.message}`);
  }

  // A missing table is expected before migration 003; anything else isn't.
  const typesMissing = Boolean(typesRes.error);
  if (typesRes.error && !/does not exist|schema cache|not find the table/i.test(typesRes.error.message)) {
    throw new Error(`transaction_types: ${typesRes.error.message}`);
  }

  return {
    businesses: (businessesRes.data ?? []) as RealBusiness[],
    accounts: (accountsRes.data ?? []) as RealLedgerAccount[],
    transactions: (transactionsRes.data ?? []) as RealTransaction[],
    types: typesMissing ? FALLBACK_TYPES : ((typesRes.data ?? []) as TransactionType[]),
    typesTableExists: !typesMissing,
  };
}

/**
 * The home screen for a business with no herd — a realtor, a rental. Today's
 * dairy figures mean nothing there, so this is what's left when you take
 * them away: the ledger, which every business type has.
 *
 * Scoped server-side by business_id rather than fetched whole and filtered
 * in the component, so switching business can't leave another business's
 * money on screen.
 */
export interface BusinessOverview {
  today: string;
  monthIncome: number;
  monthExpenses: number;
  monthNet: number;
  monthEntries: number;
  /** Most recent entries across all time, newest first. */
  recent: RealTransaction[];
  /** Opening balance plus every entry posted against the account. */
  balances: { account: string; balance: number }[];
  /** Type codes on this business's transactions that aren't in the lookup
   * table, so the totals above knowingly exclude them. */
  unknownTypes: string[];
}

export async function fetchBusinessOverview(businessId: number, todayIso: string): Promise<BusinessOverview> {
  const monthStart = `${todayIso.slice(0, 7)}-01`;

  const [accountsRes, transactionsRes, typesRes] = await Promise.all([
    supabase.from("ledger_accounts").select("id, name, opening_balance, business_id").eq("business_id", businessId),
    supabase
      .from("ledger_transactions")
      .select("id, business_id, date, type, category, amount, note, payer, account, order_id")
      .eq("business_id", businessId)
      .order("date", { ascending: false }),
    supabase.from("transaction_types").select("code, label, direction, active, sort_order").order("sort_order"),
  ]);

  for (const [label, res] of [
    ["ledger_accounts", accountsRes],
    ["ledger_transactions", transactionsRes],
  ] as const) {
    if (res.error) throw new Error(`${label}: ${res.error.message}`);
  }

  // Missing before migration 003; anything else is a real failure.
  if (typesRes.error && !/does not exist|schema cache|not find the table/i.test(typesRes.error.message)) {
    throw new Error(`transaction_types: ${typesRes.error.message}`);
  }

  const accounts = (accountsRes.data ?? []) as RealLedgerAccount[];
  const transactions = (transactionsRes.data ?? []) as RealTransaction[];
  const types = typeMap(typesRes.error ? FALLBACK_TYPES : ((typesRes.data ?? []) as TransactionType[]));

  const month = transactions.filter((t) => t.date >= monthStart && t.date <= todayIso);
  const monthTotals = summarise(month, types);
  const allTime = summarise(transactions, types);

  // An account with no opening_balance row still gets a line if anything was
  // posted to it — otherwise the money would be invisible.
  const balances = new Map<string, number>();
  for (const a of accounts) balances.set(a.name, Number(a.opening_balance ?? 0));
  for (const t of transactions) {
    const name = t.account?.trim();
    if (!name) continue;
    const amount = Math.abs(Number(t.amount));
    const signed =
      directionOf(t, types) === "income" ? amount : directionOf(t, types) === "expense" ? -amount : 0;
    balances.set(name, (balances.get(name) ?? 0) + signed);
  }

  return {
    today: todayIso,
    monthIncome: monthTotals.income,
    monthExpenses: monthTotals.expenses,
    monthNet: monthTotals.net,
    monthEntries: month.length,
    recent: transactions.slice(0, 8),
    balances: [...balances].map(([account, balance]) => ({ account, balance })).sort((a, b) => a.account.localeCompare(b.account)),
    unknownTypes: allTime.unknownTypes,
  };
}

export async function addTransactionType(input: {
  code: string;
  label: string;
  direction: Exclude<Direction, "unknown">;
}): Promise<TransactionType> {
  const { data, error } = await supabase
    .from("transaction_types")
    .insert({
      code: input.code.trim().toLowerCase(),
      label: input.label.trim(),
      direction: input.direction,
    })
    .select("code, label, direction, active, sort_order")
    .single();

  if (error) throw new Error(error.message);
  return data as TransactionType;
}

/**
 * How a transaction moves the books. `neutral` is a real answer, not a
 * failure — an account transfer is neither income nor expense and must stay
 * out of Net. `unknown` means the type isn't in the lookup table at all.
 */
export type Direction = "income" | "expense" | "neutral" | "unknown";

export interface TransactionType {
  code: string;
  label: string;
  direction: Exclude<Direction, "unknown">;
  active: boolean;
  sort_order: number;
}

/**
 * Fallback for before migration 003 creates public.transaction_types. Keeps
 * the app working against the current schema instead of erroring, and makes
 * the pre-migration state visible rather than silent.
 */
export const FALLBACK_TYPES: TransactionType[] = [
  { code: "income", label: "Income", direction: "income", active: true, sort_order: 10 },
  { code: "expense", label: "Expense", direction: "expense", active: true, sort_order: 20 },
];

export type TypeMap = Map<string, TransactionType>;

export function typeMap(types: TransactionType[]): TypeMap {
  return new Map(types.map((t) => [t.code, t]));
}

export function directionOf(t: RealTransaction, types: TypeMap): Direction {
  return types.get(t.type.trim())?.direction ?? "unknown";
}

export function summarise(transactions: RealTransaction[], types: TypeMap) {
  let income = 0;
  let expenses = 0;
  let neutral = 0;
  let unknown = 0;
  const unknownTypes = new Set<string>();

  for (const t of transactions) {
    const amount = Math.abs(Number(t.amount));
    switch (directionOf(t, types)) {
      case "income":
        income += amount;
        break;
      case "expense":
        expenses += amount;
        break;
      case "neutral":
        neutral += amount;
        break;
      default:
        unknown += amount;
        unknownTypes.add(t.type.trim() || "(blank)");
    }
  }

  return {
    income,
    expenses,
    net: income - expenses,
    neutral,
    unknown,
    unknownTypes: [...unknownTypes],
  };
}

export async function addTransaction(input: {
  businessId: number;
  date: string;
  type: string;
  category: string;
  amount: number;
  note: string | null;
  payer: string;
  account: string;
}): Promise<RealTransaction> {
  const { data, error } = await supabase
    .from("ledger_transactions")
    .insert({
      business_id: input.businessId,
      date: input.date,
      type: input.type,
      category: input.category,
      amount: input.amount,
      note: input.note,
      payer: input.payer,
      account: input.account,
    })
    .select("id, business_id, date, type, category, amount, note, payer, account, order_id")
    .single();

  if (error) throw new Error(error.message);
  return data as RealTransaction;
}

/**
 * Correct an entry that is already posted.
 *
 * A straight overwrite: `ledger_transactions` keeps no `updated_at`, no
 * revision and no soft delete, so the row after this is the only row there
 * ever was. That is worth knowing before leaning on it as an audit trail —
 * it is a cheque book you can rub out, not a journal.
 *
 * The business can move too. An entry logged against the farm that belonged
 * to the rental is one of the likelier things to be fixing, and RLS checks
 * membership of the business being written either way.
 */
export async function updateTransaction(input: {
  id: number;
  businessId: number;
  date: string;
  type: string;
  category: string;
  amount: number;
  note: string | null;
  payer: string;
  account: string;
}): Promise<RealTransaction> {
  const { data, error } = await supabase
    .from("ledger_transactions")
    .update({
      business_id: input.businessId,
      date: input.date,
      type: input.type,
      category: input.category,
      amount: input.amount,
      note: input.note,
      payer: input.payer,
      account: input.account,
    })
    .eq("id", input.id)
    .select("id, business_id, date, type, category, amount, note, payer, account, order_id")
    .single();

  if (error) throw new Error(error.message);
  return data as RealTransaction;
}

/**
 * Remove an entry.
 *
 * Hard: the table has no `deleted_at`, so this is gone rather than hidden.
 *
 * Anything attributed to an animal has to be taken off it **first**. The
 * foreign key from `herd.cost_entries` and `herd.revenue_entries` is `on
 * delete set null`, so deleting the transaction on its own would leave the
 * animal carrying a cost with nothing tying it back to the cheque — a figure
 * on an animal's record that no page can explain. The caller does that part,
 * because undoing an attribution is a herd write and lives in
 * `lib/attribution.ts`.
 */
export async function deleteTransaction(id: number): Promise<void> {
  // `select()` so a delete that matched nothing is an error rather than a
  // shrug. RLS does not refuse a row you may not touch — it filters it, and
  // the delete then succeeds having removed nothing. Without this the page
  // would close the panel, re-read, and show the entry still sitting there
  // with no word about why.
  const { data, error } = await supabase
    .from("ledger_transactions")
    .delete()
    .eq("id", id)
    .select("id");
  if (error) throw new Error(error.message);
  if ((data ?? []).length === 0) {
    throw new Error(`Entry ${id} was not deleted — it may belong to a business you are not a member of.`);
  }
}

/**
 * What the "payer" field holds, named for the way the money moves. On income
 * it's who paid you; on an expense it's who you paid, so one word can't name
 * both. The stored field is the same either way.
 */
export function counterpartyLabel(direction: string | undefined): string {
  if (direction === "income") return "Paid by";
  if (direction === "expense") return "Paid to";
  return "From / to";
}
