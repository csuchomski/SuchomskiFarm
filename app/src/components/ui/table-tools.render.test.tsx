// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GridRow } from "./GridRow";
import { NoMatches, SortHeader, TableFilter, useTableView } from "./TableTools";
import type { TableColumn } from "../../lib/table-view";

/** The pieces every table is made sortable and filterable with. */

type Row = { id: number; name: string; qty: number };
const cols: TableColumn<Row>[] = [
  { key: "name", value: (r) => r.name },
  { key: "qty", value: (r) => r.qty },
];

function Table({ rows }: { rows: Row[] }) {
  const view = useTableView(rows, cols);
  return (
    <div>
      <TableFilter view={view} label="Filter things" noun="things" />
      <GridRow cols="1fr 80px" as="header">
        <SortHeader view={view} col="name">Name</SortHeader>
        <SortHeader view={view} col="qty" className="text-right hide-sm">Qty</SortHeader>
      </GridRow>
      {view.rows.map((r) => (
        <GridRow key={r.id} cols="1fr 80px" as="body">
          <span className="cell-name">{r.name}</span>
          <span>{r.qty}</span>
        </GridRow>
      ))}
      <NoMatches view={view} />
    </div>
  );
}

const many: Row[] = ["Cass", "Ann", "Bo", "Dee", "Eve", "Flo", "Gus"].map((name, i) => ({ id: i, name, qty: (i * 7) % 5 }));
const shown = () => [...document.querySelectorAll(".cell-name")].map((n) => n.textContent);

afterEach(cleanup);

describe("A sortable heading", () => {
  it("sorts up, down, then back to how the table came", () => {
    render(<Table rows={many} />);
    const name = screen.getByRole("button", { name: /^Name/ });
    fireEvent.click(name);
    expect(shown()).toEqual(["Ann", "Bo", "Cass", "Dee", "Eve", "Flo", "Gus"]);
    expect(name.textContent).toContain("sorted ascending");
    fireEvent.click(name);
    expect(shown()[0]).toBe("Gus");
    expect(name.textContent).toContain("sorted descending");
    fireEvent.click(name);
    expect(shown()).toEqual(many.map((r) => r.name));
    expect(name.textContent).not.toContain("sorted");
  });

  it("keeps the heading cell's own classes, so alignment and phone hiding still work", () => {
    render(<Table rows={many} />);
    const cell = screen.getByRole("button", { name: /^Qty/ }).parentElement!;
    expect(cell.className).toContain("text-right");
    expect(cell.className).toContain("hide-sm");
  });
});

describe("The filter box", () => {
  it("narrows the rows and says how many it's showing", () => {
    render(<Table rows={many} />);
    fireEvent.change(screen.getByLabelText("Filter things"), { target: { value: "e" } });
    expect(shown()).toEqual(["Dee", "Eve"]);
    expect(screen.getByText("2 of 7 things")).toBeTruthy();
  });

  it("says so when nothing matches, and clears", () => {
    render(<Table rows={many} />);
    const box = screen.getByLabelText("Filter things") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "zzz" } });
    expect(screen.getByText(/Nothing matches “zzz”/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the filter" }));
    expect(box.value).toBe("");
    expect(shown()).toHaveLength(7);
  });

  it("clears on Escape", () => {
    render(<Table rows={many} />);
    const box = screen.getByLabelText("Filter things") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "ann" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.value).toBe("");
  });

  it("works with sorting: filtered rows stay sorted", () => {
    render(<Table rows={many} />);
    fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Name/ }));
    fireEvent.change(screen.getByLabelText("Filter things"), { target: { value: "e" } });
    expect(shown()).toEqual(["Eve", "Dee"]);
  });

  it("isn't offered on a short table", () => {
    render(<Table rows={many.slice(0, 3)} />);
    expect(screen.queryByLabelText("Filter things")).toBeNull();
    // Sorting still is.
    expect(screen.getByRole("button", { name: /^Name/ })).toBeTruthy();
  });
});
