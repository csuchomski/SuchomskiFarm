// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/**
 * One product's page: its numbers, its settings, each batch with where it
 * came from and a way to add, correct or take out stock, and what's been
 * sold and taken out.
 */

const business = { id: 5, name: "Suchomski Family Farm", type: "farm" };

vi.mock("../lib/workspace", () => ({
  useWorkspace: () => ({
    loading: false, error: null, businesses: [business], business, modules: ["herd", "store", "books"],
    farmId: "farm-1", role: "owner", userId: "u1", migrated: true, setBusinessId: vi.fn(),
  }),
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("../lib/auth", () => ({
  useAuth: () => ({ session: { user: { id: "u1" } }, loading: false }),
  signOut: vi.fn(),
}));

const milk = {
  id: 1, name: "Milk", unit: "gallon", price: 10, forecast_override: null, icon: "Milk", type_code: "milk", jars_per_unit: 2,
  onHand: 3, claimed: 0.5, openToShop: 2.5,
  batches: [
    { id: 21, product_id: 1, produced_date: "2026-12-21", quantity: 2, reserved: 0.5, herd_animal_id: null },
    { id: 20, product_id: 1, produced_date: "2026-12-20", quantity: 1, reserved: 0, herd_animal_id: null },
  ],
};
const eggs = {
  id: 3, name: "Eggs", unit: "dozen", price: 7, forecast_override: null, icon: null, type_code: "eggs", jars_per_unit: null,
  onHand: 12, claimed: 2, openToShop: 10,
  batches: [{ id: 30, product_id: 3, produced_date: "2026-12-19", quantity: 12, reserved: 2, herd_animal_id: null }],
};

const updateProduct = vi.fn(async (_id: number, _d: unknown) => ({}));
const addInventoryBatch = vi.fn(async (_input: unknown) => ({}));
const discardInventory = vi.fn(async (_input: unknown) => {});
const editInventoryBatch = vi.fn(async (_input: unknown) => {});

vi.mock("../lib/store-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store-data")>()),
  updateProduct: (id: number, d: unknown) => updateProduct(id, d),
  addInventoryBatch: (input: unknown) => addInventoryBatch(input),
  discardInventory: (input: unknown) => discardInventory(input),
  editInventoryBatch: (input: unknown) => editInventoryBatch(input),
  fetchStoreData: vi.fn(async () => ({
    products: [milk, eggs],
    discards: [
      { id: 1, product_id: 1, product_name: "Milk", quantity: 10, reason: "Kept for the house", batch_produced_date: "2026-12-16", created_at: "2026-12-18T15:00:00Z" },
      { id: 2, product_id: 1, product_name: "Milk", quantity: 0.05, reason: "Personal use", batch_produced_date: "2026-12-21", auto_remainder: true, created_at: "2026-12-21T15:00:00Z" },
      { id: 3, product_id: 3, product_name: "Eggs", quantity: 1, reason: "Poured out", batch_produced_date: "2026-12-19", created_at: "2026-12-20T15:00:00Z" },
    ],
    // Dec 21's milk is from Patience; Dec 20's from her and Daisy.
    production: [
      { id: "r1", animal_id: "p1", product_id: 1, product_name: "Milk", quantity: 2, unit: "gallon", produced_date: "2026-12-21", batch_id: 21 },
      { id: "r2", animal_id: "p1", product_id: 1, product_name: "Milk", quantity: 0.5, unit: "gallon", produced_date: "2026-12-20", batch_id: 20 },
      { id: "r3", animal_id: "d1", product_id: 1, product_name: "Milk", quantity: 0.5, unit: "gallon", produced_date: "2026-12-20", batch_id: 20 },
    ],
  })),
}));

const cow = (id: string, barn: string) => ({
  id, ear_tag: id.toUpperCase(), barn_name: barn, sex: "female", class: "cow", status: "active",
  birth_date: "2019-04-01", sire_id: null, dam_id: null, notes: null, purpose: "dairy", origin: "raised", record_type: "herd",
});
const milking = (animalId: string) => ({
  id: `l-${animalId}`, animal_id: animalId, lactation_number: 5, fresh_date: "2026-10-22", dry_off_date: null,
  calving_id: null, peak_milk_lb: null, peak_dim: null, total_yield_lb: null, me305_lb: null, termination_reason: "",
});
let lactationRows: ReturnType<typeof milking>[] = [milking("p1")];

vi.mock("../lib/herd", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/herd")>()),
  fetchAnimals: vi.fn(async () => [cow("p1", "Patience"), cow("d1", "Daisy")]),
}));
vi.mock("../lib/lactations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/lactations")>()),
  fetchLactations: vi.fn(async () => lactationRows),
}));

const recordMilkings = vi.fn(async (_input: unknown) => ({ records: [], batchId: 1, batchQuantity: 1 }));
vi.mock("../lib/milkings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/milkings")>()),
  fetchMilkProduct: vi.fn(async () => ({ id: 1, name: "Milk", unit: "gallon" })),
  recordMilkings: (input: unknown) => recordMilkings(input),
}));

// Far off unless a test says otherwise, so nothing is held whatever day this runs.
const FAR = "2099-01-04";
let weeklyStart: string | null = FAR;
let weeklyDay = "Sunday";
vi.mock("../lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/schedules")>()),
  fetchSchedules: vi.fn(async () => [
    { id: 1, customer_id: "chris", product_id: 1, quantity: 6, day: weeklyDay, start_date: weeklyStart, skipped_dates: [],
      fulfilled_dates: [], cancelled_at: null, business_id: 5, note: "" },
  ]),
}));

const sale = (id: number, product_id: number, d: string, who: string, q: number, pm: string, status = "completed") => ({
  id, customer_id: who, product_id, quantity: q, status, reserved_date: `${d}T15:00:00Z`,
  picked_up_date: status === "completed" ? `${d}T15:00:00Z` : null, cancelled_date: null,
  unit_price: 10, total_cost: q * 10, amount_paid: q * 10, payment_method: pm, business_id: 5,
});
vi.mock("../lib/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/orders")>()),
  fetchOrders: vi.fn(async () => [
    sale(10, 1, "2026-12-20", "chris", 6, "Cash"),
    sale(11, 1, "2026-12-16", "andrew", 1, "Venmo"),
    sale(12, 1, "2026-12-21", "andrew", 1, "Cash", "reserved"), // not sold yet
    sale(13, 3, "2026-12-19", "chris", 2, "Cash"), // eggs
  ]),
  fetchCustomers: vi.fn(async () => [
    { id: "chris", first_name: "Chris", last_name: "Zignego", email: "c@example.com", phone: null, role: "buyer", archived_at: null, created_at: null, has_login: true },
    { id: "andrew", first_name: "Andrew", last_name: "S", email: "a@example.com", phone: null, role: "buyer", archived_at: null, created_at: null, has_login: true },
  ]),
}));

afterEach(() => {
  cleanup();
  for (const f of [updateProduct, addInventoryBatch, discardInventory, editInventoryBatch, recordMilkings]) f.mockClear();
  lactationRows = [milking("p1")];
  weeklyStart = FAR;
  weeklyDay = "Sunday";
});

const mount = async (id: number) => {
  const { default: StoreProduct } = await import("./StoreProduct");
  render(
    <MemoryRouter initialEntries={[`/store/products/${id}`]}>
      <Routes>
        <Route path="/store/products/:id" element={<StoreProduct />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole("region", { name: "Inventory" });
};
const box = (name: string) => within(screen.getByRole("region", { name }));

describe("A product's page · numbers", () => {
  it("shows stock, reserved, available, price, value, and what weekly pickups hold", async () => {
    await mount(1);
    const stats = document.querySelector(".product-stats") as HTMLElement;
    const text = stats.textContent ?? "";
    for (const bit of ["3 gal", "Stock", "0.5 gal", "Reserved", "2.5 gal", "Available", "$10 / gal", "Price", "$30.00", "Value", "6 gal", "Held weekly"]) {
      expect(text).toContain(bit);
    }
  });

  it("counts a weekly pickup coming up as reserved, but still lets the stock be taken out", async () => {
    const { todayLocal } = await import("../lib/local-time");
    const { WEEKDAYS } = await import("../lib/schedules");
    weeklyStart = null;
    weeklyDay = WEEKDAYS[new Date(`${todayLocal()}T00:00:00Z`).getUTCDay()];
    await mount(1);
    const tile = (label: string) =>
      within(document.querySelector(".product-stats") as HTMLElement).getByText(label).parentElement!.textContent;
    expect(tile("Stock")).toContain("3 gal");
    expect(tile("Reserved")).toContain("3 gal");
    expect(tile("Available")).toContain("0 gal");
    expect(tile("Held weekly")).toContain("6 gal");
    expect(box("Inventory").getAllByRole("button", { name: /Take out of batch/ })).toHaveLength(2);
  });

  it("says so for a product that isn't on the farm", async () => {
    const { default: StoreProduct } = await import("./StoreProduct");
    render(
      <MemoryRouter initialEntries={["/store/products/999"]}>
        <Routes>
          <Route path="/store/products/:id" element={<StoreProduct />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText(/No product #999/)).toBeTruthy();
  });
});

describe("A product's page · details", () => {
  const edit = () => fireEvent.click(screen.getByRole("button", { name: "Edit" }));

  it("keeps its settings put away until Edit", async () => {
    await mount(1);
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    edit();
    expect(screen.getByRole("region", { name: "Details" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("throws away changes on Cancel", async () => {
    await mount(1);
    edit();
    fireEvent.change(box("Details").getByLabelText("Price / unit"), { target: { value: "99" } });
    fireEvent.click(box("Details").getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    edit();
    expect((box("Details").getByLabelText("Price / unit") as HTMLInputElement).value).toBe("10");
    expect(updateProduct).not.toHaveBeenCalled();
  });

  it("saves only once something's changed, keeping its type, then puts the settings away", async () => {
    await mount(1);
    edit();
    const save = box("Details").getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(box("Details").getByLabelText("Price / unit"), { target: { value: "12" } });
    fireEvent.click(box("Details").getByRole("radio", { name: "Cheese" }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await vi.waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    expect(updateProduct.mock.calls[0]).toEqual([
      1,
      { name: "Milk", unit: "gallon", price: "12", forecastOverride: "", typeCode: "milk", icon: "cheese", hideWhenEmpty: false },
    ]);
    await vi.waitFor(() => expect(screen.queryByRole("region", { name: "Details" })).toBeNull());
  });

  it("turns on hiding it in the store when it's out", async () => {
    await mount(1);
    edit();
    const box_ = box("Details");
    const check = box_.getByLabelText("Hide in store when out of stock") as HTMLInputElement;
    expect(check.checked).toBe(false);
    fireEvent.click(check);
    fireEvent.click(box_.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    expect(updateProduct.mock.calls[0][1]).toMatchObject({ hideWhenEmpty: true });
  });

  it("shows its icon pressed, from an older name for it", async () => {
    await mount(1);
    edit();
    expect(box("Details").getByRole("radio", { checked: true }).getAttribute("aria-label")).toBe("Milk");
  });
});

describe("A product's page · inventory", () => {
  const rows = () => box("Inventory").getAllByRole("row");

  it("lists each batch: when it came in, which cows it's from, qty, reserved, available, value", async () => {
    await mount(1);
    const inv = screen.getByRole("region", { name: "Inventory" }).textContent ?? "";
    expect(inv).toContain("Mon, Dec 21");
    expect(inv).toContain("Patience, Daisy");
    expect(inv).toContain("$20.00");
    expect(inv).toContain("$30.00");
    expect(rows).toBeTruthy();
  });

  it("sends a batch made from milkings to the Milking page to be changed", async () => {
    await mount(1);
    const edit = box("Inventory").getByRole("link", { name: "Edit 2026-12-21 on the Milking page" });
    expect(edit.getAttribute("href")).toBe("/milking");
    expect(box("Inventory").queryByRole("button", { name: /Edit batch/ })).toBeNull();
  });

  it("corrects a batch entered by hand, but not below what's reserved", async () => {
    await mount(3);
    fireEvent.click(box("Inventory").getByRole("button", { name: "Edit batch 2026-12-19" }));
    const form = within(screen.getByRole("group", { name: "Edit batch 2026-12-19" }));
    const save = form.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    fireEvent.change(form.getByLabelText("Quantity"), { target: { value: "1" } });
    expect(save.disabled).toBe(true);
    expect(form.getByText("At least 2 — that's reserved")).toBeTruthy();

    fireEvent.change(form.getByLabelText("Quantity"), { target: { value: "11" } });
    fireEvent.change(form.getByLabelText("Came in"), { target: { value: "2026-12-18" } });
    fireEvent.click(save);
    await vi.waitFor(() => expect(editInventoryBatch).toHaveBeenCalledTimes(1));
    expect(editInventoryBatch.mock.calls[0][0]).toEqual({ batchId: 30, producedDate: "2026-12-18", quantity: 11 });
  });

  it("takes some out of one batch, no more than it has unreserved", async () => {
    await mount(1);
    fireEvent.click(box("Inventory").getByRole("button", { name: "Take out of batch 2026-12-21" }));
    const form = within(screen.getByRole("group", { name: "Take out of batch 2026-12-21" }));
    const go = form.getByRole("button", { name: "Take out" }) as HTMLButtonElement;
    fireEvent.change(form.getByLabelText("Quantity to take out"), { target: { value: "2" } });
    expect(go.disabled).toBe(true); // 0.5 of its 2 is reserved
    fireEvent.change(form.getByLabelText("Quantity to take out"), { target: { value: "1" } });
    fireEvent.change(form.getByLabelText("Reason"), { target: { value: "Fed to bottle calf" } });
    fireEvent.click(go);
    await vi.waitFor(() => expect(discardInventory).toHaveBeenCalledTimes(1));
    expect(discardInventory.mock.calls[0][0]).toEqual({ productId: 1, quantity: 1, reason: "Fed to bottle calf", batchId: 21 });
  });

  it("adds milk, credited to the only cow milking", async () => {
    await mount(1);
    fireEvent.click(box("Inventory").getByRole("button", { name: "+ Add" }));
    const form = within(screen.getByRole("group", { name: "Add inventory" }));
    fireEvent.change(form.getByLabelText("Quantity"), { target: { value: "1.5" } });
    expect(form.getByText("From Patience")).toBeTruthy();
    fireEvent.click(form.getByRole("button", { name: "Add" }));
    await vi.waitFor(() => expect(recordMilkings).toHaveBeenCalledTimes(1));
    expect(recordMilkings.mock.calls[0][0]).toMatchObject({ productId: 1, entries: [{ animalId: "p1", quantity: 1.5 }] });
    expect(addInventoryBatch).not.toHaveBeenCalled();
  });

  it("says milk isn't credited when several cows are milking, unless it's split per cow", async () => {
    lactationRows = [milking("p1"), milking("d1")];
    await mount(1);
    fireEvent.click(box("Inventory").getByRole("button", { name: "+ Add" }));
    const form = within(screen.getByRole("group", { name: "Add inventory" }));
    fireEvent.change(form.getByLabelText("Quantity"), { target: { value: "3" } });
    expect(form.getByText(/Not credited to a cow/)).toBeTruthy();

    fireEvent.click(form.getByRole("button", { name: "Per cow" }));
    fireEvent.change(form.getByLabelText("gal from Patience"), { target: { value: "2" } });
    fireEvent.change(form.getByLabelText("gal from Daisy"), { target: { value: "1.25" } });
    expect((form.getByLabelText("Quantity") as HTMLInputElement).value).toBe("3.25");
    fireEvent.click(form.getByRole("button", { name: "Add" }));
    await vi.waitFor(() => expect(recordMilkings).toHaveBeenCalledTimes(1));
    expect(recordMilkings.mock.calls[0][0]).toMatchObject({
      entries: [
        { animalId: "p1", quantity: 2 },
        { animalId: "d1", quantity: 1.25 },
      ],
    });
  });

  it("adds anything else as plain stock", async () => {
    await mount(3);
    fireEvent.click(box("Inventory").getByRole("button", { name: "+ Add" }));
    const form = within(screen.getByRole("group", { name: "Add inventory" }));
    fireEvent.change(form.getByLabelText("Came in"), { target: { value: "2026-12-20" } });
    fireEvent.change(form.getByLabelText("Quantity"), { target: { value: "4" } });
    fireEvent.click(form.getByRole("button", { name: "Add" }));
    await vi.waitFor(() => expect(addInventoryBatch).toHaveBeenCalledTimes(1));
    expect(addInventoryBatch.mock.calls[0][0]).toEqual({ businessId: 5, productId: 3, producedDate: "2026-12-20", quantity: 4 });
    expect(recordMilkings).not.toHaveBeenCalled();
  });
});

describe("A product's page · sales and taken out", () => {
  it("lists what was sold of this product, with totals and who bought it", async () => {
    await mount(1);
    const sales = box("Sales");
    expect(sales.getByText("7 gal · $70.00")).toBeTruthy();
    expect(sales.getByRole("link", { name: "Chris Zignego" }).getAttribute("href")).toBe("/store/customers/chris");
    expect(sales.getByText("Venmo")).toBeTruthy();
    // Not the reservation still waiting, nor the eggs.
    expect(sales.getAllByRole("link")).toHaveLength(2);
  });

  it("lists what was taken out, marking the automatic leftovers", async () => {
    await mount(1);
    const out = box("Taken out");
    expect(out.getByText("10.05 gal")).toBeTruthy();
    expect(out.getByText("Kept for the house")).toBeTruthy();
    expect(out.getAllByText(/· auto/)).toHaveLength(1);
    expect(out.queryByText("Poured out")).toBeNull(); // the eggs'
  });
});
