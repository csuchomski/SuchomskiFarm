import { describe, expect, it } from "vitest";
import { filterRows, nextSort, sortRows, type TableColumn } from "./table-view";

/** Sorting and filtering, the same on every table. */

interface Row { name: string; tag: string; gallons: number | null; date: string | null }
const rows: Row[] = [
  { name: "Patience", tag: "Tag 10", gallons: 1.5, date: "2026-12-07" },
  { name: "Daisy", tag: "Tag 9", gallons: null, date: "2026-12-01" },
  { name: "Éclair", tag: "Tag 2", gallons: 12, date: null },
  { name: "Bess", tag: "Tag 9", gallons: 2, date: "2026-11-30" },
];
const cols: TableColumn<Row>[] = [
  { key: "name", value: (r) => r.name },
  { key: "tag", value: (r) => r.tag },
  { key: "gallons", value: (r) => r.gallons, text: (r) => (r.gallons === null ? "" : `${r.gallons} gal`) },
  { key: "date", value: (r) => r.date },
];
const names = (rs: Row[]) => rs.map((r) => r.name);

describe("sorting", () => {
  it("compares numbers as numbers, not as text", () => {
    expect(names(sortRows(rows, cols, { key: "gallons", dir: "asc" }))).toEqual(["Patience", "Bess", "Éclair", "Daisy"]);
  });

  it("reads numbers inside text the way people do", () => {
    expect(names(sortRows(rows, cols, { key: "tag", dir: "asc" }))).toEqual(["Éclair", "Daisy", "Bess", "Patience"]);
  });

  it("puts blanks last both ways", () => {
    expect(names(sortRows(rows, cols, { key: "gallons", dir: "desc" })).at(-1)).toBe("Daisy");
    expect(names(sortRows(rows, cols, { key: "date", dir: "desc" })).at(-1)).toBe("Éclair");
    expect(names(sortRows(rows, cols, { key: "date", dir: "asc" }))).toEqual(["Bess", "Daisy", "Patience", "Éclair"]);
  });

  it("keeps ties in the table's own order", () => {
    // Daisy and Bess are both Tag 9; Daisy came first.
    const sorted = names(sortRows(rows, cols, { key: "tag", dir: "desc" }));
    expect(sorted.indexOf("Daisy")).toBeLessThan(sorted.indexOf("Bess"));
  });

  it("leaves the order alone with no sort, or an unknown column", () => {
    expect(sortRows(rows, cols, null)).toBe(rows);
    expect(names(sortRows(rows, cols, { key: "nope", dir: "asc" }))).toEqual(names(rows));
  });
});

describe("filtering", () => {
  it("matches every word, in any column, ignoring case and accents", () => {
    expect(names(filterRows(rows, cols, "eclair"))).toEqual(["Éclair"]);
    expect(names(filterRows(rows, cols, "TAG 9"))).toEqual(["Daisy", "Bess"]);
    expect(names(filterRows(rows, cols, "bess 9"))).toEqual(["Bess"]);
    expect(names(filterRows(rows, cols, "bess 10"))).toEqual([]);
  });

  it("searches the words on screen where a column says so", () => {
    // "gal" is only in the words on screen, never in the value.
    expect(names(filterRows(rows, cols, "gal"))).toEqual(["Patience", "Éclair", "Bess"]);
  });

  it("shows everything for an empty filter", () => {
    expect(filterRows(rows, cols, "   ")).toBe(rows);
  });
});

describe("clicking a heading", () => {
  it("goes ascending, descending, then back to the table's own order", () => {
    const a = nextSort(null, "name");
    expect(a).toEqual({ key: "name", dir: "asc" });
    const b = nextSort(a, "name");
    expect(b).toEqual({ key: "name", dir: "desc" });
    expect(nextSort(b, "name")).toBeNull();
  });

  it("starts ascending on a different column", () => {
    expect(nextSort({ key: "name", dir: "desc" }, "date")).toEqual({ key: "date", dir: "asc" });
  });
});
