import { supabase, herdSchema } from "./supabase";
import type { RealLactation } from "./lactations";

/**
 * Recording a milking, and the two things it feeds.
 *
 * A milking is a row in herd.production_records: which cow, which product,
 * how much, what day. From there:
 *
 *   → the store, through inventory_batches. Milkings for one product on one
 *     day pool into a single batch, which is what the shop actually sells.
 *     production_records.batch_id points at it.
 *
 *   → lactations, by date window. There is no lactation_id on a production
 *     record; milk belongs to whichever lactation covers that cow on that
 *     date. Derived rather than stored, so correcting a fresh date corrects
 *     the history with it.
 *
 * Milk can also reach inventory without any milking behind it — the Store
 * screen writes a batch directly. Those batches are real stock and must not
 * be treated as an error, but they can't be attributed to a cow. See
 * `unattributedBatches`.
 */

export interface RealProductionRecord {
  id: string;
  animal_id: string;
  product_id: number;
  product_name: string;
  quantity: number;
  unit: string;
  produced_date: string;
  batch_id: number | null;
  note: string;
  /** When she was milked (085). Null on records from before times were kept. */
  milked_at?: string | null;
}

export const PRODUCTION_COLUMNS =
  "id, animal_id, product_id, product_name, quantity, unit, produced_date, batch_id, note, milked_at";

/** One cow's share of a milking. */
export interface MilkingEntry {
  animalId: string;
  /** Blank means "not milked" rather than zero — see `enteredEntries`. */
  quantity: string;
}

// ─── pure logic ────────────────────────────────────────────────────────

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The entries a person actually filled in. A blank box means that cow
 * wasn't milked, which is different from milking her and getting nothing —
 * storing a 0.000 row for every dry cow every day would bury the real data.
 */
export function enteredEntries(entries: MilkingEntry[]): { animalId: string; quantity: number }[] {
  return entries
    .filter((e) => e.quantity.trim() !== "")
    .map((e) => ({ animalId: e.animalId, quantity: Number(e.quantity) }));
}

export function totalOf(entries: MilkingEntry[]): number {
  return round3(enteredEntries(entries).reduce((s, e) => s + (Number.isFinite(e.quantity) ? e.quantity : 0), 0));
}

/**
 * A reason the milking can't be saved, or null.
 *
 * `time` and `nowTime` are "HH:MM" on the farm's clock. A time later than now
 * is only the future on today's date; 9 pm on yesterday's is a catch-up.
 */
export function validateMilkings(
  entries: MilkingEntry[],
  todayIso: string,
  producedDate: string,
  time?: string,
  nowTime?: string,
): string | null {
  if (!producedDate) return "A date is required.";
  if (producedDate > todayIso) return "Can't record a milking in the future.";
  if (time !== undefined) {
    if (!/^\d{2}:\d{2}$/.test(time)) return "A time is required.";
    if (nowTime !== undefined && producedDate === todayIso && time > nowTime) {
      return "Can't record a milking in the future.";
    }
  }

  const filled = entries.filter((e) => e.quantity.trim() !== "");
  if (filled.length === 0) return "Enter a quantity for at least one animal.";

  for (const e of filled) {
    const n = Number(e.quantity);
    if (!Number.isFinite(n)) return "Quantities must be numbers.";
    if (n < 0) return "A quantity can't be negative.";
  }
  return null;
}

/** The time on the wall right now, "HH:MM", for the time box. */
export function nowTimeLocal(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/**
 * The instant a day and a wall-clock time make, where the farmer is. A date
 * and time with no zone are read as local by every browser; routing them
 * through anything that assumes UTC would move an evening milking to the
 * next morning.
 */
export function milkedAtIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const d = new Date(`${date}T${time}:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** "6:30 PM" for a stored time; null for a record that has none. */
export function milkingTimeLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/**
 * One day's milkings in the order they happened: timed ones by their time,
 * then the ones with no time (entered before times were kept) last.
 */
export function milkingsOnDay<T extends { produced_date: string; milked_at?: string | null }>(
  records: T[],
  date: string,
): T[] {
  return records
    .filter((r) => r.produced_date === date)
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const ta = a.r.milked_at ? Date.parse(a.r.milked_at) : Infinity;
      const tb = b.r.milked_at ? Date.parse(b.r.milked_at) : Infinity;
      return ta - tb || a.i - b.i;
    })
    .map(({ r }) => r);
}

export interface MilkingDay<T> {
  date: string;
  /** That day's milkings, in the order they happened. */
  records: T[];
  total: number;
}

/**
 * The last `days` days, today first, each with what was recorded on it, and
 * the days with nothing included: when catching up, the empty day is the one
 * you're looking for.
 */
export function recentMilkingDays<T extends { produced_date: string; milked_at?: string | null; quantity: number }>(
  records: T[],
  todayIso: string,
  days = 7,
): MilkingDay<T>[] {
  const start = Date.parse(`${todayIso}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(start - i * 86_400_000).toISOString().slice(0, 10);
    const onDay = milkingsOnDay(records, date);
    return { date, records: onDay, total: round3(onDay.reduce((s, r) => s + Number(r.quantity), 0)) };
  });
}

// ─── history ───────────────────────────────────────────────────────────

export type HistoryRange = "7d" | "14d" | "1m" | "3m" | "6m" | "all";

export const HISTORY_RANGES: { key: HistoryRange; label: string }[] = [
  { key: "7d", label: "7 days" },
  { key: "14d", label: "14 days" },
  { key: "1m", label: "1 month" },
  { key: "3m", label: "3 months" },
  { key: "6m", label: "6 months" },
  { key: "all", label: "All time" },
];

const isoMinusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/**
 * The first day a range covers, ending today. Months are calendar months:
 * a month back from 11 December starts on 12 November, so the range is a
 * month long and today is in it. Null for all time.
 */
export function historyStart(range: HistoryRange, todayIso: string): string | null {
  if (range === "all") return null;
  if (range === "7d") return isoMinusDays(todayIso, 6);
  if (range === "14d") return isoMinusDays(todayIso, 13);
  const months = range === "1m" ? 1 : range === "3m" ? 3 : 6;
  const d = new Date(`${todayIso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  // 31 May back a month is 30 April, not 1 May.
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return isoMinusDays(d.toISOString().slice(0, 10), -1);
}

export interface MilkingHistory<T> {
  /** Newest first. */
  days: MilkingDay<T>[];
  total: number;
  milkings: number;
  /** Days with at least one milking. */
  daysMilked: number;
  /** Average over the days she was milked; null when there were none. */
  perDay: number | null;
  from: string | null;
  to: string;
}

/**
 * The milkings in a range, for one cow or one lactation if asked, grouped by
 * day, newest first.
 *
 * A lactation is a cow between two dates, so choosing one narrows both: her
 * milk only, from freshening to dry-off (or today), inside the range. Short
 * ranges list the days with nothing on them too — catching up, the empty day
 * is the one you're looking for. Over a month that would be a page of blanks,
 * so longer ranges list only the days with milk.
 */
export function milkingHistory<
  T extends { animal_id: string; produced_date: string; milked_at?: string | null; quantity: number },
>(input: {
  records: T[];
  todayIso: string;
  range: HistoryRange;
  animalId?: string | null;
  lactation?: Pick<RealLactation, "animal_id" | "fresh_date" | "dry_off_date"> | null;
}): MilkingHistory<T> {
  const { records, todayIso, range, lactation } = input;
  const animalId = lactation?.animal_id ?? input.animalId ?? null;
  let from = historyStart(range, todayIso);
  let to = todayIso;
  if (lactation) {
    if (from === null || lactation.fresh_date > from) from = lactation.fresh_date;
    if (lactation.dry_off_date !== null && lactation.dry_off_date < to) to = lactation.dry_off_date;
  }

  const chosen = records.filter(
    (r) =>
      (animalId === null || r.animal_id === animalId) &&
      (from === null || r.produced_date >= from) &&
      r.produced_date <= to,
  );

  const dates = new Set(chosen.map((r) => r.produced_date));
  if ((range === "7d" || range === "14d") && from !== null) {
    for (let d = to; d >= from; d = isoMinusDays(d, 1)) dates.add(d);
  }

  const days = [...dates]
    .sort((a, b) => (a < b ? 1 : -1))
    .map((date) => {
      const onDay = milkingsOnDay(chosen, date);
      return { date, records: onDay, total: round3(onDay.reduce((s, r) => s + Number(r.quantity), 0)) };
    });
  const total = round3(chosen.reduce((s, r) => s + Number(r.quantity), 0));
  const daysMilked = days.filter((d) => d.records.length > 0).length;
  return {
    days,
    total,
    milkings: chosen.length,
    daysMilked,
    perDay: daysMilked ? round3(total / daysMilked) : null,
    from,
    to,
  };
}

/** What a correction has to hold before it's sent. */
export function validateMilkingEdit(input: {
  animalId: string;
  quantity: string;
  date: string;
  time: string;
  todayIso: string;
  nowTime: string;
}): string | null {
  if (!input.animalId) return "Pick the cow.";
  const raw = input.quantity.trim();
  if (raw === "") return "How much?";
  const n = Number(raw);
  if (!Number.isFinite(n)) return "The quantity has to be a number.";
  if (n <= 0) return "A milking needs a quantity above zero. To take it off, use Remove.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return "A date is required.";
  if (input.date > input.todayIso) return "Can't record a milking in the future.";
  if (input.time !== "" && !/^\d{2}:\d{2}$/.test(input.time)) return "That time isn't complete.";
  if (input.time !== "" && input.date === input.todayIso && input.time > input.nowTime) {
    return "Can't record a milking in the future.";
  }
  return null;
}

/**
 * Milk recorded against a lactation: same cow, and produced between
 * freshening and dry-off. The dry-off day itself counts — she was milked
 * that morning.
 */
export function milkForLactation(lactation: RealLactation, records: RealProductionRecord[]): number {
  return round3(
    records
      .filter(
        (r) =>
          r.animal_id === lactation.animal_id &&
          r.produced_date >= lactation.fresh_date &&
          (lactation.dry_off_date === null || r.produced_date <= lactation.dry_off_date),
      )
      .reduce((s, r) => s + Number(r.quantity), 0),
  );
}

/**
 * The best single day of a lactation, and how many days in it fell.
 * Days are summed first: two milkings on one day are one day's yield, and
 * taking the max record rather than the max day would under-report a herd
 * milked twice.
 */
export function peakOf(
  lactation: RealLactation,
  records: RealProductionRecord[],
): { quantity: number; dim: number } | null {
  const byDay = new Map<string, number>();
  for (const r of records) {
    if (r.animal_id !== lactation.animal_id) continue;
    if (r.produced_date < lactation.fresh_date) continue;
    if (lactation.dry_off_date !== null && r.produced_date > lactation.dry_off_date) continue;
    byDay.set(r.produced_date, (byDay.get(r.produced_date) ?? 0) + Number(r.quantity));
  }
  if (byDay.size === 0) return null;

  let best: { date: string; quantity: number } | null = null;
  for (const [date, quantity] of byDay) {
    if (!best || quantity > best.quantity || (quantity === best.quantity && date < best.date)) {
      best = { date, quantity };
    }
  }
  const dim = Math.round(
    (Date.parse(`${best!.date}T00:00:00Z`) - Date.parse(`${lactation.fresh_date}T00:00:00Z`)) / 86_400_000,
  );
  return { quantity: round3(best!.quantity), dim };
}

/** Milk with no lactation covering it — recorded against a cow who has no
 *  lactation open on that date, so it counts for the store but for no
 *  lactation total. Worth showing rather than silently dropping. */
export function unattributedMilk(records: RealProductionRecord[], lactations: RealLactation[]): RealProductionRecord[] {
  return records.filter(
    (r) =>
      !lactations.some(
        (l) =>
          l.animal_id === r.animal_id &&
          r.produced_date >= l.fresh_date &&
          (l.dry_off_date === null || r.produced_date <= l.dry_off_date),
      ),
  );
}

/**
 * Production totalled per animal.
 *
 * The Store screen used to render one cell per production record, which is
 * unbounded — two cows milked daily is well over a thousand cells in a
 * year, all-time, with no way to read "how much has she given". Grouping by
 * animal bounds it to the size of the herd and answers the question the
 * section is actually asking.
 *
 * `days` counts distinct dates rather than records, so a cow milked twice
 * on one day counts as one day.
 */
export interface AnimalProduction {
  animalId: string;
  total: number;
  days: number;
  first: string;
  last: string;
}

export function byAnimal(
  // Structural rather than RealProductionRecord: store-data.ts declares its
  // own production record type without `note`, and this only ever reads
  // three fields. Taking the minimum lets both callers pass theirs.
  records: { animal_id: string; quantity: number; produced_date: string }[],
): AnimalProduction[] {
  const acc = new Map<string, { total: number; dates: Set<string> }>();

  for (const r of records) {
    const entry = acc.get(r.animal_id) ?? { total: 0, dates: new Set<string>() };
    entry.total += Number(r.quantity);
    entry.dates.add(r.produced_date);
    acc.set(r.animal_id, entry);
  }

  return [...acc]
    .map(([animalId, { total, dates }]) => {
      const sorted = [...dates].sort();
      return {
        animalId,
        total: round3(total),
        days: dates.size,
        first: sorted[0],
        last: sorted[sorted.length - 1],
      };
    })
    // Heaviest producer first — that's what the section is read for.
    .sort((a, b) => b.total - a.total || a.animalId.localeCompare(b.animalId));
}

/** Batches with no milking behind them — stock added straight from the
 *  Store screen. Real inventory, just not traceable to an animal. */
export function unattributedBatches(
  batches: { id: number; product_id: number; produced_date: string; quantity: number }[],
  records: RealProductionRecord[],
): typeof batches {
  const claimed = new Set(records.map((r) => r.batch_id).filter((id): id is number => id !== null));
  return batches.filter((b) => !claimed.has(b.id));
}

/**
 * The product a milking produces. Chosen by type_code, with a name match
 * as a fallback — the same rule the dashboard uses, so the two can't
 * disagree about what counts as milk.
 *
 * The fallback was written for before migration 008 populated type_code.
 * 008 has since been confirmed run, but the fallback still earns its place:
 * the backfill was deliberately conservative and left one product untyped,
 * and any product added without a type would be invisible to milk detection
 * without it.
 *
 * Returns null rather than guessing when the business sells no milk: a
 * hardcoded product id would write eggs against a cow on any farm whose
 * ids happen to differ.
 */
export interface MilkProduct {
  id: number;
  name: string;
  unit: string;
}

export function findMilkProduct(
  products: { id: number; name: string; unit: string; type_code?: string | null }[],
): MilkProduct | null {
  const typed = products.find((p) => p.type_code === "milk");
  const chosen = typed ?? products.find((p) => /\bmilk\b/i.test(p.name)) ?? null;
  return chosen ? { id: chosen.id, name: chosen.name, unit: chosen.unit } : null;
}

// ─── access ────────────────────────────────────────────────────────────

/** Products for a business, enough to find the milk one. Retries without
 *  selecting type_code at all, for a database where 008 hasn't run and the
 *  column doesn't exist — matching lib/dashboard-data.ts. */
export async function fetchMilkProduct(businessId: number): Promise<MilkProduct | null> {
  const withType = await supabase
    .from("products")
    .select("id, name, unit, type_code")
    .eq("business_id", businessId)
    .order("id");

  if (!withType.error) {
    return findMilkProduct((withType.data ?? []) as Parameters<typeof findMilkProduct>[0]);
  }
  if (!/type_code|column|schema cache/i.test(withType.error.message)) {
    throw new Error(`products: ${withType.error.message}`);
  }

  const without = await supabase.from("products").select("id, name, unit").eq("business_id", businessId).order("id");
  if (without.error) throw new Error(`products: ${without.error.message}`);
  return findMilkProduct((without.data ?? []) as Parameters<typeof findMilkProduct>[0]);
}

export async function fetchProductionRecords(farmId: string): Promise<RealProductionRecord[]> {
  const { data, error } = await herdSchema()
    .from("production_records")
    .select(PRODUCTION_COLUMNS)
    .eq("farm_id", farmId)
    .is("deleted_at", null)
    .order("produced_date", { ascending: false });

  if (error) throw new Error(`herd.production_records: ${error.message}`);
  return (data ?? []) as RealProductionRecord[];
}

/**
 * Write a day's milkings and put the milk into inventory.
 *
 * One call to `herd.record_milkings` (073), which does both in a single
 * transaction. It used to be three requests from here — read the batch, move
 * it, insert the milkings — which had two faults. The batch write went
 * straight at `inventory_batches`, which since 071 only an owner may touch, so
 * a helper could not record milk at all. And if the last request failed, the
 * stock had already moved.
 *
 * The rules are the same ones this function used to follow, now kept in the
 * database: the batch is the one this day's milkings already point at, never
 * one found by date; and it is added to, never recomputed, because it can
 * hold stock entered by hand. `productName` and `unit` are taken from the
 * product row there rather than trusted from here.
 */
export async function recordMilkings(input: {
  farmId: string;
  businessId: number;
  productId: number;
  productName: string;
  unit: string;
  producedDate: string;
  entries: { animalId: string; quantity: number }[];
  note?: string;
  /** When she was milked, as an ISO instant; its local day is producedDate.
   * Left out, the record has no time. */
  milkedAt?: string;
}): Promise<{ records: RealProductionRecord[]; batchId: number; batchQuantity: number }> {
  const { data, error } = await herdSchema().rpc("record_milkings", {
    p_farm_id: input.farmId,
    p_product_id: input.productId,
    p_produced_date: input.producedDate,
    p_entries: input.entries.map((e) => ({ animal_id: e.animalId, quantity: e.quantity })),
    p_note: input.note ?? "",
    ...(input.milkedAt ? { p_milked_at: input.milkedAt } : {}),
  });
  if (error) throw new Error(error.message);

  const out = data as { batch_id: number; batch_quantity: number | string; records: RealProductionRecord[] | null };
  return {
    records: out.records ?? [],
    batchId: Number(out.batch_id),
    batchQuantity: Number(out.batch_quantity),
  };
}

/**
 * Correct a milking: which cow, how much, which day, what time, the note.
 *
 * herd.edit_milking (086) moves the milk with it: more milk goes into the
 * day's batch, less comes out, another day moves it from one batch to the
 * other. It refuses what the stock can't cover — milk already sold isn't
 * there to take back.
 */
export async function editMilking(input: {
  id: string;
  animalId: string;
  quantity: number;
  producedDate: string;
  /** ISO instant, or null for no time. */
  milkedAt: string | null;
  note: string;
}): Promise<RealProductionRecord> {
  const { data, error } = await herdSchema().rpc("edit_milking", {
    p_id: input.id,
    p_animal_id: input.animalId,
    p_quantity: input.quantity,
    p_produced_date: input.producedDate,
    p_milked_at: input.milkedAt,
    p_note: input.note,
  });
  if (error) throw new Error(error.message);
  return data as RealProductionRecord;
}

/** Take a milking back: its milk comes out of stock, and the record is kept
 * but marked deleted. Same rule as a correction about milk already sold. */
export async function removeMilking(id: string): Promise<void> {
  const { error } = await herdSchema().rpc("remove_milking", { p_id: id });
  if (error) throw new Error(error.message);
}
