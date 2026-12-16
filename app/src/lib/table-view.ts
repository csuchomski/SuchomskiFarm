/**
 * Sorting and filtering for any table in the app.
 *
 * A table names its columns once — a key, and how to read that column's value
 * from a row — and gets back its rows filtered by what was typed and sorted
 * by the column picked. The rules are the same on every page:
 *
 *   - Filtering matches every word typed, in any column, ignoring case and
 *     accents: "pat 1.5" finds Patience's 1.5-gallon milkings.
 *   - Sorting compares numbers as numbers and dates as dates; text compares
 *     the way people read it ("Tag 9" before "Tag 10").
 *   - Blanks go last whichever way a column is sorted, so a column with a
 *     few empty cells doesn't open on a screen of nothing.
 *   - Rows that tie keep the order the page gave them, which is the order
 *     the table had before anyone sorted it.
 *   - A third click on the same heading goes back to that original order.
 */

export type SortDir = "asc" | "desc";

export interface SortState {
  key: string;
  dir: SortDir;
}

export type CellValue = string | number | boolean | Date | null | undefined;

export interface TableColumn<T> {
  key: string;
  /** What this column sorts by. A date as an ISO string sorts correctly. */
  value: (row: T) => CellValue;
  /** What filtering searches, when it differs from the value: the words on
   * screen ("Sun, Dec 20"), a name behind an id. Defaults to the value. */
  text?: (row: T) => string | null | undefined;
}

/** Tables shorter than this get sorting but no filter box: there's nothing
 * to search for in five rows. */
export const FILTER_MIN_ROWS = 6;

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");

const isBlank = (v: CellValue) => v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (typeof v === "number" && Number.isNaN(v));

const asText = (v: CellValue): string => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  return String(v);
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Two cells' order, ascending. Both are known not to be blank. */
export function compareCells(a: CellValue, b: CellValue): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return collator.compare(asText(a), asText(b));
}

export function sortRows<T>(rows: T[], columns: TableColumn<T>[], sort: SortState | null): T[] {
  if (!sort) return rows;
  const col = columns.find((c) => c.key === sort.key);
  if (!col) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: col.value(row) }))
    .sort((a, b) => {
      const ab = isBlank(a.v);
      const bb = isBlank(b.v);
      if (ab || bb) return ab === bb ? a.i - b.i : ab ? 1 : -1;
      return sign * compareCells(a.v, b.v) || a.i - b.i;
    })
    .map((x) => x.row);
}

/** Every word of the query has to appear in some column of the row. */
export function filterRows<T>(rows: T[], columns: TableColumn<T>[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const hay = columns
      .map((c) => fold(asText(c.text ? c.text(row) : c.value(row))))
      .join("\u0001");
    return words.every((w) => hay.includes(w));
  });
}

/** Ascending, then descending, then back to the table's own order. */
export function nextSort(current: SortState | null, key: string): SortState | null {
  if (!current || current.key !== key) return { key, dir: "asc" };
  if (current.dir === "asc") return { key, dir: "desc" };
  return null;
}
