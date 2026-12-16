import { useId, useMemo, useState, type ReactNode } from "react";
import {
  FILTER_MIN_ROWS,
  filterRows,
  nextSort,
  sortRows,
  type SortState,
  type TableColumn,
} from "../../lib/table-view";
import "./table-tools.css";

/**
 * A table's sorting and filtering, kept in the page that shows it.
 *
 * Give it the rows and the columns (lib/table-view.ts), render `view.rows`,
 * put a <SortHeader> in each heading cell and a <TableFilter> above the
 * table. Sorting and the filter are per visit: leaving the page puts the
 * table back as it was.
 */
export interface TableView<T> {
  rows: T[];
  /** Rows before filtering. */
  total: number;
  query: string;
  setQuery: (q: string) => void;
  sort: SortState | null;
  sortBy: (key: string) => void;
  /** Whether the table is long enough to offer a filter box. */
  filterable: boolean;
}

export function useTableView<T>(
  rows: T[],
  columns: TableColumn<T>[],
  options: { defaultSort?: SortState | null; minRowsForFilter?: number } = {},
): TableView<T> {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortState | null>(
    options.defaultSort ?? null,
  );
  // Columns are usually written inline, so they're new each render; what
  // they read is what matters, and that changes with the rows.
  const shown = useMemo(
    () => sortRows(filterRows(rows, columns, query), columns, sort),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, query, sort],
  );
  return {
    rows: shown,
    total: rows.length,
    query,
    setQuery,
    sort,
    sortBy: (key) => setSort((s) => nextSort(s, key)),
    filterable: rows.length >= (options.minRowsForFilter ?? FILTER_MIN_ROWS),
  };
}

const DIR_WORDS = {
  asc: "sorted ascending",
  desc: "sorted descending",
} as const;

/**
 * A heading that sorts its column. It keeps the heading cell's own classes
 * (alignment, hiding on a phone) so it drops into a GridRow header in place
 * of the plain <span>.
 */
export function SortHeader({
  view,
  col,
  children,
  className = "",
}: {
  /** A table view, or any sort state of the page's own. */
  view: Pick<TableView<unknown>, "sort" | "sortBy">;
  col: string;
  children: ReactNode;
  className?: string;
}) {
  const dir = view.sort?.key === col ? view.sort.dir : null;
  return (
    <span className={`sort-head-cell ${className}`.trim()}>
      <button
        type="button"
        className={`sort-head ${dir ? "sort-head--on" : ""}`}
        onClick={() => view.sortBy(col)}
        title={
          dir === "asc"
            ? "Sorted ascending: click for descending"
            : dir === "desc"
              ? "Sorted descending: click for the original order"
              : "Sort by this column"
        }
      >
        <span>{children}</span>
        <svg
          className="sort-head__arrow"
          width="9"
          height="11"
          viewBox="0 0 9 11"
          aria-hidden="true"
        >
          {dir !== "desc" && (
            <path d="M4.5 1 L8 5 H1 Z" opacity={dir === "asc" ? 1 : 0.35} />
          )}
          {dir !== "asc" && (
            <path d="M4.5 10 L8 6 H1 Z" opacity={dir === "desc" ? 1 : 0.35} />
          )}
        </svg>
        {dir && <span className="sr-only">, {DIR_WORDS[dir]}</span>}
      </button>
    </span>
  );
}

/**
 * The filter box over a table, with how many rows it's showing. Not shown on
 * a table too short to need one (FILTER_MIN_ROWS), unless something is
 * already typed.
 */
export function TableFilter<T>({
  view,
  label,
  placeholder = "Filter…",
  noun = "rows",
}: {
  view: TableView<T>;
  /** What it filters, read out to a screen reader: "Filter transactions". */
  label: string;
  placeholder?: string;
  /** Plural for the count: "entries", "animals". */
  noun?: string;
}) {
  const id = useId();
  if (!view.filterable && view.query === "") return null;
  const filtering = view.query.trim() !== "";
  return (
    <div className="table-filter" role="search">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      {/* The icon sits in a box with the input, so it stays centred on the
          input when the count wraps to a line of its own on a phone. */}
      <span className="table-filter__box">
        <svg
          className="table-filter__icon"
          width="14"
          height="14"
          viewBox="0 0 14 14"
          aria-hidden="true"
        >
          <circle
            cx="6"
            cy="6"
            r="4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path d="M9.5 9.5 L13 13" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        <input
          id={id}
          className="table-filter__input"
          type="search"
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          value={view.query}
          onChange={(e) => view.setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") view.setQuery("");
          }}
        />
      </span>
      {filtering && (
        <span className="table-filter__count" aria-live="polite">
          {view.rows.length} of {view.total} {noun}
        </span>
      )}
      {filtering && (
        <button
          type="button"
          className="link-button table-filter__clear"
          onClick={() => view.setQuery("")}
        >
          Clear
        </button>
      )}
    </div>
  );
}

/** Shown in place of the rows when a filter leaves none. */
export function NoMatches<T>({ view }: { view: TableView<T> }) {
  if (view.rows.length > 0 || view.query.trim() === "") return null;
  return (
    <p className="table-no-matches">
      Nothing matches “{view.query.trim()}”.{" "}
      <button
        type="button"
        className="link-button"
        onClick={() => view.setQuery("")}
      >
        Clear the filter
      </button>
    </p>
  );
}
