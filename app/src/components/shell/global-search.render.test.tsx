// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The search box in the top bar. It was a picture of a search box — a
 * magnifying glass and some grey words that did nothing when clicked.
 */

let role = "owner";
vi.mock("../../lib/workspace", () => ({
  useWorkspace: () => ({
    farmId: "farm-1",
    business: { id: 5, name: "Suchomski Family Farm", type: "farm" },
    modules: ["herd", "store", "books"],
    role,
  }),
}));

const loadSearchItems = vi.fn(async (_input: unknown) => [
  { kind: "animal" as const, label: "Patience", detail: "Tag 12 · cow", to: "/animals/12", also: ["12"] },
  { kind: "customer" as const, label: "Cass Lund", detail: "cass@example.com", to: "/store/customers/c1", also: ["cass@example.com"] },
  { kind: "product" as const, label: "Milk", detail: "Product · by the gallon", to: "/store/products?product=1", also: [] },
  { kind: "page" as const, label: "Lactations", detail: "Milking", to: "/lactations", also: ["Milking"] },
]);
vi.mock("../../lib/global-search", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/global-search")>()),
  loadSearchItems: (input: unknown) => loadSearchItems(input),
}));

afterEach(() => {
  cleanup();
  role = "owner";
  loadSearchItems.mockClear();
});

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

const mount = async () => {
  const { GlobalSearch } = await import("./GlobalSearch");
  render(
    <MemoryRouter initialEntries={["/"]}>
      <GlobalSearch placeholder="Search everything" />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByRole("combobox", { name: "Search Grazerbook" }) as HTMLInputElement;
};

describe("The search box", () => {
  it("is a real box you can type in, and finds things as you type", async () => {
    const box = await mount();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "pat" } });
    expect(await screen.findByRole("option", { name: /Patience/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Cass Lund/ })).toBeNull();
    expect(loadSearchItems).toHaveBeenCalledTimes(1);
    expect(loadSearchItems.mock.calls[0][0]).toMatchObject({ farmId: "farm-1", businessId: 5, isOwner: true });
  });

  it("opens the first match on Enter", async () => {
    const box = await mount();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "cass" } });
    await screen.findByRole("option", { name: /Cass Lund/ });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.getByTestId("where").textContent).toBe("/store/customers/c1");
    expect(box.value).toBe("");
  });

  it("moves through results with the arrow keys, round from the top to the bottom", async () => {
    const box = await mount();
    fireEvent.focus(box);
    // "l": Lactations (starts with it), Cass Lund (a word that does), Milk (has one).
    fireEvent.change(box, { target: { value: "l" } });
    await screen.findByRole("option", { name: /Lactations/ });
    expect(screen.getAllByRole("option").map((o) => o.querySelector(".topbar__result-label")?.textContent)).toEqual([
      "Lactations",
      "Cass Lund",
      "Milk",
    ]);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.getByTestId("where").textContent).toBe("/store/customers/c1");

    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "l" } });
    await screen.findByRole("option", { name: /Lactations/ });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.getByTestId("where").textContent).toBe("/store/products?product=1");
  });

  it("opens a result when it's clicked", async () => {
    const box = await mount();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "milk" } });
    await screen.findAllByRole("option");
    const milk = screen.getAllByRole("option").find((o) => o.querySelector(".topbar__result-label")?.textContent === "Milk")!;
    fireEvent.click(milk);
    expect(screen.getByTestId("where").textContent).toBe("/store/products?product=1");
  });

  it("says so when nothing matches", async () => {
    const box = await mount();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "zebra" } });
    expect(await screen.findByText("Nothing matches “zebra”.")).toBeTruthy();
  });

  it("clears and closes on Escape", async () => {
    const box = await mount();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "pat" } });
    await screen.findByRole("option", { name: /Patience/ });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.value).toBe("");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("jumps to the box on '/', but not while typing in another field", async () => {
    const box = await mount();
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
    });
    expect(document.activeElement).toBe(box);
    box.blur();
    const other = document.createElement("input");
    document.body.appendChild(other);
    other.focus();
    act(() => {
      other.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
    });
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("has a search button for phones, which opens the box", async () => {
    const box = await mount();
    const button = screen.getByRole("button", { name: "Search" });
    fireEvent.click(button);
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(box.closest(".topbar__search")?.className).toContain("topbar__search--open");
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(box.closest(".topbar__search")?.className).not.toContain("topbar__search--open");
  });

  it("doesn't look up customers for someone who isn't the owner", async () => {
    role = "helper";
    const box = await mount();
    fireEvent.focus(box);
    await waitFor(() => expect(loadSearchItems).toHaveBeenCalledTimes(1));
    expect(loadSearchItems.mock.calls[0][0]).toMatchObject({ isOwner: false });
  });
});
