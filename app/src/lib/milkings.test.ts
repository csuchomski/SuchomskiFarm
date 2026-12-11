import { describe, expect, it } from "vitest";
import {
  byAnimal,
  enteredEntries,
  findMilkProduct,
  milkForLactation,
  milkingsOnDay,
  historyStart,
  milkingHistory,
  validateMilkingEdit,
  recentMilkingDays,
  peakOf,
  totalOf,
  unattributedBatches,
  unattributedMilk,
  validateMilkings,
  type MilkingEntry,
  type RealProductionRecord,
} from "./milkings";
import type { RealLactation } from "./lactations";

const rec = (over: Partial<RealProductionRecord> = {}): RealProductionRecord => ({
  id: over.id ?? "r1",
  animal_id: over.animal_id ?? "a1",
  product_id: over.product_id ?? 1,
  product_name: "Milk",
  quantity: over.quantity ?? 5,
  unit: "gallon",
  produced_date: over.produced_date ?? "2026-08-04",
  // `??` would turn an explicit null back into 13, making a batch-less
  // record impossible to express — which is exactly the case being tested.
  batch_id: "batch_id" in over ? (over.batch_id ?? null) : 13,
  note: "",
});

const lac = (over: Partial<RealLactation> = {}): RealLactation => ({
  id: over.id ?? "l1",
  animal_id: over.animal_id ?? "a1",
  lactation_number: 1,
  fresh_date: over.fresh_date ?? "2026-01-01",
  dry_off_date: over.dry_off_date ?? null,
  calving_id: null,
  peak_milk_lb: null,
  peak_dim: null,
  total_yield_lb: null,
  me305_lb: null,
  termination_reason: "",
});

const TODAY = "2026-08-06";
const e = (animalId: string, quantity: string): MilkingEntry => ({ animalId, quantity });

describe("enteredEntries / totalOf", () => {
  it("ignores blank boxes rather than storing zeros", () => {
    // A blank means "not milked". Writing a 0.000 row for every dry cow
    // every day would bury the real production.
    const entries = [e("a1", "5"), e("a2", ""), e("a3", "  ")];
    expect(enteredEntries(entries)).toEqual([{ animalId: "a1", quantity: 5 }]);
  });

  it("keeps an explicit zero, which is a real answer", () => {
    expect(enteredEntries([e("a1", "0")])).toEqual([{ animalId: "a1", quantity: 0 }]);
  });

  it("totals what was entered", () => {
    expect(totalOf([e("a1", "5"), e("a2", "2"), e("a3", "")])).toBe(7);
  });

  it("doesn't accumulate floating-point noise", () => {
    expect(totalOf([e("a1", "0.1"), e("a2", "0.2")])).toBe(0.3);
  });
});

describe("validateMilkings", () => {
  it("accepts a normal entry", () => {
    expect(validateMilkings([e("a1", "5")], TODAY, "2026-08-04")).toBeNull();
  });

  it("rejects a future date", () => {
    expect(validateMilkings([e("a1", "5")], TODAY, "2026-09-01")).toMatch(/future/);
  });

  it("accepts today", () => {
    expect(validateMilkings([e("a1", "5")], TODAY, TODAY)).toBeNull();
  });

  it("rejects an empty sheet", () => {
    expect(validateMilkings([e("a1", ""), e("a2", "")], TODAY, TODAY)).toMatch(/at least one/);
  });

  it("rejects nonsense and negatives", () => {
    expect(validateMilkings([e("a1", "abc")], TODAY, TODAY)).toMatch(/numbers/);
    expect(validateMilkings([e("a1", "-2")], TODAY, TODAY)).toMatch(/negative/);
  });
});

describe("milkForLactation", () => {
  const records = [
    rec({ id: "r1", animal_id: "a1", produced_date: "2026-02-01", quantity: 5 }),
    rec({ id: "r2", animal_id: "a1", produced_date: "2026-03-01", quantity: 4 }),
    rec({ id: "r3", animal_id: "a2", produced_date: "2026-03-01", quantity: 9 }),
    rec({ id: "r4", animal_id: "a1", produced_date: "2025-12-01", quantity: 7 }),
  ];

  it("sums only this cow's milk inside the window", () => {
    expect(milkForLactation(lac({ animal_id: "a1", fresh_date: "2026-01-01" }), records)).toBe(9);
  });

  it("excludes milk from before she freshened", () => {
    // r4 predates the lactation; counting it would inflate the total with
    // the previous lactation's milk.
    expect(milkForLactation(lac({ animal_id: "a1", fresh_date: "2026-02-15" }), records)).toBe(4);
  });

  it("counts the dry-off day itself", () => {
    const l = lac({ animal_id: "a1", fresh_date: "2026-01-01", dry_off_date: "2026-03-01" });
    expect(milkForLactation(l, records)).toBe(9);
  });

  it("excludes milk after dry-off", () => {
    const l = lac({ animal_id: "a1", fresh_date: "2026-01-01", dry_off_date: "2026-02-15" });
    expect(milkForLactation(l, records)).toBe(5);
  });

  it("is zero when she has no milk recorded", () => {
    expect(milkForLactation(lac({ animal_id: "zzz" }), records)).toBe(0);
  });
});

describe("peakOf", () => {
  it("sums a day before comparing, so twice-a-day milking isn't halved", () => {
    // The failure this guards: taking the largest single record would
    // report 4 as the peak when she actually gave 7 that day.
    const records = [
      rec({ id: "am", produced_date: "2026-02-10", quantity: 4 }),
      rec({ id: "pm", produced_date: "2026-02-10", quantity: 3 }),
      rec({ id: "other", produced_date: "2026-02-11", quantity: 5 }),
    ];
    expect(peakOf(lac({ fresh_date: "2026-02-01" }), records)).toEqual({ quantity: 7, dim: 9 });
  });

  it("reports days in milk at the peak, not the date", () => {
    const records = [rec({ produced_date: "2026-01-31", quantity: 6 })];
    expect(peakOf(lac({ fresh_date: "2026-01-01" }), records)).toEqual({ quantity: 6, dim: 30 });
  });

  it("breaks a tie on the earlier day", () => {
    const records = [
      rec({ id: "late", produced_date: "2026-03-01", quantity: 5 }),
      rec({ id: "early", produced_date: "2026-02-01", quantity: 5 }),
    ];
    expect(peakOf(lac({ fresh_date: "2026-01-01" }), records)?.dim).toBe(31);
  });

  it("is null with nothing recorded", () => {
    expect(peakOf(lac(), [])).toBeNull();
  });

  it("ignores another cow's records", () => {
    expect(peakOf(lac({ animal_id: "a1" }), [rec({ animal_id: "a2", quantity: 99 })])).toBeNull();
  });
});

describe("unattributedMilk", () => {
  it("finds milk recorded outside any lactation", () => {
    const records = [
      rec({ id: "in", animal_id: "a1", produced_date: "2026-02-01" }),
      rec({ id: "out", animal_id: "a1", produced_date: "2025-06-01" }),
    ];
    const found = unattributedMilk(records, [lac({ animal_id: "a1", fresh_date: "2026-01-01" })]);
    expect(found.map((r) => r.id)).toEqual(["out"]);
  });

  it("treats a cow with no lactation at all as unattributed", () => {
    // This is the current state of the farm: milk on record, no lactations.
    expect(unattributedMilk([rec()], [])).toHaveLength(1);
  });
});

describe("unattributedBatches", () => {
  it("finds batches no milking points at", () => {
    // Batches 15 and 16 are real: added straight from the Store screen.
    const batches = [
      { id: 13, product_id: 1, produced_date: "2026-08-04", quantity: 7 },
      { id: 15, product_id: 1, produced_date: "2026-08-05", quantity: 1 },
    ];
    const found = unattributedBatches(batches, [rec({ batch_id: 13 })]);
    expect(found.map((b) => b.id)).toEqual([15]);
  });

  it("ignores records with no batch at all", () => {
    const batches = [{ id: 13, product_id: 1, produced_date: "2026-08-04", quantity: 7 }];
    expect(unattributedBatches(batches, [rec({ batch_id: null })]).map((b) => b.id)).toEqual([13]);
  });
});

describe("findMilkProduct", () => {
  const p = (id: number, name: string, type_code?: string | null) => ({ id, name, unit: "gallon", type_code });

  it("prefers the typed product over a name match", () => {
    // "Milk soap" matches the name rule; type_code is the reliable answer.
    const found = findMilkProduct([p(9, "Milk soap", "soap"), p(1, "Raw Jersey", "milk")]);
    expect(found?.id).toBe(1);
  });

  it("falls back to the name before migration 008 populates type_code", () => {
    expect(findMilkProduct([p(3, "Eggs"), p(1, "Milk")])?.id).toBe(1);
  });

  it("is null when the business sells no milk, rather than guessing", () => {
    // Guessing here would write eggs against a cow.
    expect(findMilkProduct([p(3, "Eggs", "eggs"), p(4, "Pork", "meat")])).toBeNull();
  });

  it("is null for an empty product list", () => {
    expect(findMilkProduct([])).toBeNull();
  });

  it("carries the product's own unit rather than assuming gallons", () => {
    const found = findMilkProduct([{ id: 7, name: "Milk", unit: "litre", type_code: "milk" }]);
    expect(found).toEqual({ id: 7, name: "Milk", unit: "litre" });
  });
});

describe("byAnimal", () => {
  it("totals a cow's records into one row", () => {
    const rows = byAnimal([
      rec({ id: "a", animal_id: "a1", quantity: 5, produced_date: "2026-08-04" }),
      rec({ id: "b", animal_id: "a1", quantity: 4, produced_date: "2026-08-07" }),
    ]);
    expect(rows).toEqual([{ animalId: "a1", total: 9, days: 2, first: "2026-08-04", last: "2026-08-07" }]);
  });

  it("counts distinct days, not records", () => {
    // Milked twice on one day is one day of production, not two.
    const rows = byAnimal([
      rec({ id: "am", animal_id: "a1", quantity: 4, produced_date: "2026-08-04" }),
      rec({ id: "pm", animal_id: "a1", quantity: 3, produced_date: "2026-08-04" }),
    ]);
    expect(rows[0]).toMatchObject({ total: 7, days: 1 });
  });

  it("puts the heaviest producer first", () => {
    const rows = byAnimal([
      rec({ id: "x", animal_id: "light", quantity: 2 }),
      rec({ id: "y", animal_id: "heavy", quantity: 9 }),
    ]);
    expect(rows.map((r) => r.animalId)).toEqual(["heavy", "light"]);
  });

  it("is bounded by the herd, not the number of records", () => {
    // The bug this replaces: one cell per record grew without limit.
    const many = Array.from({ length: 200 }, (_, i) =>
      rec({ id: `r${i}`, animal_id: i % 2 ? "a1" : "a2", quantity: 1, produced_date: `2026-01-${(i % 28) + 1}` }),
    );
    expect(byAnimal(many)).toHaveLength(2);
  });

  it("is empty for no records", () => {
    expect(byAnimal([])).toEqual([]);
  });
});

describe("the time of a milking", () => {
  const one: MilkingEntry[] = [{ animalId: "a", quantity: "1.5" }];

  it("refuses a time later than now on today, but not on a day already gone", () => {
    expect(validateMilkings(one, "2026-12-09", "2026-12-09", "18:30", "09:15")).toBe(
      "Can't record a milking in the future.",
    );
    expect(validateMilkings(one, "2026-12-09", "2026-12-09", "06:10", "09:15")).toBeNull();
    // Last night's milking, entered this morning.
    expect(validateMilkings(one, "2026-12-09", "2026-12-08", "18:30", "09:15")).toBeNull();
  });

  it("needs a time when the page asks for one", () => {
    expect(validateMilkings(one, "2026-12-09", "2026-12-08", "", "09:15")).toBe("A time is required.");
    // Callers that don't deal in times are unaffected.
    expect(validateMilkings(one, "2026-12-09", "2026-12-08")).toBeNull();
  });

  it("lists a day's milkings in the order they happened, untimed ones last", () => {
    const rec = (id: string, produced_date: string, milked_at: string | null) => ({ id, produced_date, milked_at });
    const day = milkingsOnDay(
      [
        rec("old", "2026-12-08", null),
        rec("evening", "2026-12-08", "2026-12-09T00:30:00Z"),
        rec("other-day", "2026-12-07", "2026-12-07T12:00:00Z"),
        rec("morning", "2026-12-08", "2026-12-08T12:10:00Z"),
      ],
      "2026-12-08",
    );
    expect(day.map((r) => r.id)).toEqual(["morning", "evening", "old"]);
  });
});

describe("recentMilkingDays", () => {
  it("gives seven days ending today, empty ones included, with each day's total", () => {
    const r = (produced_date: string, quantity: number) => ({ produced_date, quantity, milked_at: null });
    const days = recentMilkingDays([r("2026-12-11", 1.5), r("2026-12-09", 1.4), r("2026-12-09", 1.45), r("2026-12-04", 9)], "2026-12-11");
    expect(days.map((d) => d.date)).toEqual([
      "2026-12-11", "2026-12-10", "2026-12-09", "2026-12-08", "2026-12-07", "2026-12-06", "2026-12-05",
    ]);
    expect(days.map((d) => d.total)).toEqual([1.5, 0, 2.85, 0, 0, 0, 0]);
    expect(days[2].records).toHaveLength(2);
  });

  it("crosses a month end", () => {
    expect(recentMilkingDays([], "2026-12-02", 3).map((d) => d.date)).toEqual(["2026-12-02", "2026-12-01", "2026-11-30"]);
  });
});

describe("history ranges", () => {
  it("counts back from today, months by the calendar", () => {
    expect(historyStart("7d", "2026-12-11")).toBe("2026-12-05");
    expect(historyStart("14d", "2026-12-11")).toBe("2026-11-28");
    expect(historyStart("1m", "2026-12-11")).toBe("2026-11-12");
    expect(historyStart("3m", "2026-12-11")).toBe("2026-09-12");
    expect(historyStart("6m", "2026-12-11")).toBe("2026-06-12");
    expect(historyStart("all", "2026-12-11")).toBeNull();
  });

  it("doesn't run past the end of a shorter month", () => {
    // A month back from 31 March is the last of February, so it starts 1 March.
    expect(historyStart("1m", "2026-03-31")).toBe("2026-03-01");
    expect(historyStart("1m", "2026-01-15")).toBe("2025-12-16");
  });
});

describe("milkingHistory", () => {
  const rec = (id: string, animal_id: string, produced_date: string, quantity: number) => ({
    id, animal_id, produced_date, quantity, milked_at: null,
  });
  const records = [
    rec("a", "patience", "2026-12-11", 1.5),
    rec("b", "patience", "2026-12-10", 1.2),
    rec("c", "daisy", "2026-12-10", 2),
    rec("d", "patience", "2026-11-20", 1.4),
    rec("e", "patience", "2026-06-01", 3),
  ];

  it("lists every day of a short range, gaps included, and only milked days of a long one", () => {
    const week = milkingHistory({ records, todayIso: "2026-12-11", range: "7d" });
    expect(week.days).toHaveLength(7);
    expect(week.days[0].date).toBe("2026-12-11");
    expect(week.total).toBe(4.7);
    const month = milkingHistory({ records, todayIso: "2026-12-11", range: "1m" });
    expect(month.days.map((d) => d.date)).toEqual(["2026-12-11", "2026-12-10", "2026-11-20"]);
    const all = milkingHistory({ records, todayIso: "2026-12-11", range: "all" });
    expect(all.milkings).toBe(5);
    expect(all.daysMilked).toBe(4);
  });

  it("narrows to one cow", () => {
    const h = milkingHistory({ records, todayIso: "2026-12-11", range: "all", animalId: "daisy" });
    expect(h.milkings).toBe(1);
    expect(h.total).toBe(2);
  });

  it("narrows to a lactation: her milk, between freshening and dry-off", () => {
    const lactation = { animal_id: "patience", fresh_date: "2026-11-15", dry_off_date: "2026-12-10" };
    const h = milkingHistory({ records, todayIso: "2026-12-11", range: "all", lactation });
    expect(h.days.map((d) => d.date)).toEqual(["2026-12-10", "2026-11-20"]);
    expect(h.total).toBe(2.6);
    expect(h.perDay).toBe(1.3);
    // Inside a range too: the last week of it.
    const week = milkingHistory({ records, todayIso: "2026-12-11", range: "7d", lactation });
    expect(week.days[0].date).toBe("2026-12-10");
    expect(week.days[week.days.length - 1].date).toBe("2026-12-05");
  });
});

describe("validateMilkingEdit", () => {
  const ok = { animalId: "p", quantity: "1.4", date: "2026-12-10", time: "18:30", todayIso: "2026-12-11", nowTime: "09:00" };
  it("accepts a correction, with or without a time", () => {
    expect(validateMilkingEdit(ok)).toBeNull();
    expect(validateMilkingEdit({ ...ok, time: "" })).toBeNull();
  });
  it("points at Remove rather than taking zero", () => {
    expect(validateMilkingEdit({ ...ok, quantity: "0" })).toMatch(/use Remove/);
  });
  it("refuses the future, and a half-typed amount", () => {
    expect(validateMilkingEdit({ ...ok, date: "2026-12-12" })).toBe("Can't record a milking in the future.");
    expect(validateMilkingEdit({ ...ok, date: "2026-12-11", time: "18:30" })).toBe("Can't record a milking in the future.");
    expect(validateMilkingEdit({ ...ok, quantity: "" })).toBe("How much?");
    expect(validateMilkingEdit({ ...ok, animalId: "" })).toBe("Pick the cow.");
  });
});
