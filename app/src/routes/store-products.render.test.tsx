// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

/**
 * The Products page had two buttons with no onClick — "New product" and
 * "Forecast" — so there was no way to add a product or change the price
 * every order is costed from. Nothing failed; they just did nothing, which
 * is precisely what a unit test can't see.
 */

const business = { id: 5, name: "Suchomski Family Farm", type: "farm" };

vi.mock("../lib/workspace", () => ({
  useWorkspace: () => ({
    loading: false,
    error: null,
    businesses: [business],
    business,
    modules: ["herd", "store", "books"],
    farmId: "farm-1",
    role: "owner",
    userId: "u1",
    migrated: true,
    setBusinessId: vi.fn(),
  }),
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("../lib/auth", () => ({
  useAuth: () => ({ session: { user: { id: "u1" } }, loading: false }),
  signOut: vi.fn(),
}));

vi.mock("../lib/store-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store-data")>()),
  addInventoryBatch: (input: unknown) => addInventoryBatch(input),
  discardInventory: (input: unknown) => discardInventory(input),
  fetchStoreData: vi.fn(async () => ({
    products: [
      {
        id: 1,
        name: "Milk",
        unit: "gallon",
        price: 10,
        forecast_override: null,
        onHand: 9,
        claimed: 5,
        openToShop: 4,
        batches: [{ id: 13, product_id: 1, produced_date: "2026-08-04", quantity: 7, reserved: 7, herd_animal_id: null }],
      },
    ],
    discards: discardRows,
    production: [],
  })),
}));

const discardInventory = vi.fn(async (_input: unknown) => {});
let discardRows: {
  id: number; product_id: number; product_name: string; quantity: number; reason: string;
  batch_produced_date: string | null; auto_remainder?: boolean;
}[] = [];

/** The herd, and who is milking. Nobody unless a test says so. */
const cow = (id: string, barn: string) => ({
  id, ear_tag: id.toUpperCase(), barn_name: barn, sex: "female", class: "cow", status: "active",
  birth_date: "2019-04-01", sire_id: null, dam_id: null, notes: null, purpose: "dairy", origin: "raised",
  record_type: "herd",
});
const milking = (animalId: string) => ({
  id: `l-${animalId}`, animal_id: animalId, lactation_number: 5, fresh_date: "2026-10-22", dry_off_date: null,
  calving_id: null, peak_milk_lb: null, peak_dim: null, total_yield_lb: null, me305_lb: null, termination_reason: "",
});
let herd: ReturnType<typeof cow>[] = [];
let lactationRows: ReturnType<typeof milking>[] = [];

vi.mock("../lib/herd", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/herd")>()),
  fetchAnimals: vi.fn(async () => herd),
}));

vi.mock("../lib/lactations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/lactations")>()),
  fetchLactations: vi.fn(async () => lactationRows),
}));

const recordMilkings = vi.fn(async (_input: unknown) => ({ records: [], batchId: 1, batchQuantity: 1 }));
const addInventoryBatch = vi.fn(async (_input: unknown) => ({}));

vi.mock("../lib/milkings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/milkings")>()),
  fetchMilkProduct: vi.fn(async () => ({ id: 1, name: "Milk", unit: "gallon" })),
  recordMilkings: (input: unknown) => recordMilkings(input),
}));

vi.mock("../lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/schedules")>()),
  fetchSchedules: vi.fn(async () => [
    {
      id: 1,
      customer_id: "cust-1",
      product_id: 1,
      quantity: 4,
      day: "Thursday",
      start_date: null,
      skipped_dates: [],
      fulfilled_dates: [],
      cancelled_at: null,
      business_id: 5,
      note: "",
    },
  ]),
}));

afterEach(() => {
  cleanup();
  herd = [];
  lactationRows = [];
  recordMilkings.mockClear();
  addInventoryBatch.mockClear();
});

describe("Products page", () => {
  it("opens a form when New product is pressed", async () => {
    const { default: StoreProducts } = await import("./StoreProducts");
    render(
      <MemoryRouter>
        <StoreProducts />
      </MemoryRouter>,
    );
    await screen.findAllByText("Milk");

    // Before: this button had no onClick at all.
    fireEvent.click(screen.getByRole("button", { name: "New product" }));
    expect(screen.getByText("New product", { selector: ".eyebrow" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Raw milk")).toBeTruthy();
  });

  it("edits an existing product, pre-filled with its price", async () => {
    const { default: StoreProducts } = await import("./StoreProducts");
    render(
      <MemoryRouter>
        <StoreProducts />
      </MemoryRouter>,
    );
    await screen.findAllByText("Milk");

    fireEvent.click(screen.getByRole("button", { name: "edit" }));
    expect(screen.getByText("Edit product")).toBeTruthy();
    const price = screen.getByDisplayValue("10") as HTMLInputElement;
    expect(price).toBeTruthy();
  });

  it("shows what standing orders have promised, rather than a hard-coded dash", async () => {
    const { default: StoreProducts } = await import("./StoreProducts");
    const { container } = render(
      <MemoryRouter>
        <StoreProducts />
      </MemoryRouter>,
    );
    await screen.findAllByText("Milk");
    // 4 gallons every Thursday.
    expect(container.textContent).toContain("4");
  });

  it("points Forecast at the forecast page", async () => {
    const { default: StoreProducts } = await import("./StoreProducts");
    const { container } = render(
      <MemoryRouter>
        <StoreProducts />
      </MemoryRouter>,
    );
    await screen.findAllByText("Milk");
    const link = container.querySelector('a[href="/store/forecast"]');
    expect(link).toBeTruthy();
    expect(link?.textContent).toContain("Forecast");
  });

  it("offers taking stock out, limited to unreserved stock", async () => {
    const { default: StoreProducts } = await import("./StoreProducts");
    render(
      <MemoryRouter>
        <StoreProducts />
      </MemoryRouter>,
    );
    await screen.findAllByText("Milk");

    fireEvent.click(screen.getByRole("button", { name: "take out" }));
    for (const reason of ["Fed to bottle calf", "Kept for the house", "Fed to Pigs", "Poured out"]) {
      expect(screen.getByRole("option", { name: reason })).toBeTruthy();
    }

    // While the field is empty the form asks for a quantity.
    expect(screen.getByText(/How much is coming out of stock/)).toBeTruthy();

    // 9 on hand, 5 already claimed by an order, so only 4 can go. Trying to
    // throw out 6 is refused before it reaches discard_inventory, which
    // would otherwise raise 'Not enough unreserved inventory'.
    fireEvent.change(screen.getByRole("spinbutton", { name: "Quantity to take out" }), { target: { value: "6" } });
    expect(screen.getByText(/Only 4 unreserved/)).toBeTruthy();
  });

  it("takes milk out for the bottle calf", async () => {
    discardInventory.mockClear();
    const { default: StoreProducts } = await import("./StoreProducts");
    render(
      <MemoryRouter>
        <StoreProducts />
      </MemoryRouter>,
    );
    await screen.findAllByText("Milk");

    fireEvent.click(screen.getByRole("button", { name: "take out" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Quantity to take out" }), { target: { value: "0.5" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Reason" }), { target: { value: "Fed to bottle calf" } });
    fireEvent.click(screen.getByRole("button", { name: "Take out" }));

    await vi.waitFor(() => expect(discardInventory).toHaveBeenCalledTimes(1));
    expect(discardInventory.mock.calls[0][0]).toMatchObject({ productId: 1, quantity: 0.5, reason: "Fed to bottle calf" });
  });

  it("lists what was taken out of stock, marking the automatic leftovers", async () => {
    discardRows = [
      { id: 1, product_id: 1, product_name: "Milk", quantity: 0.5, reason: "Fed to bottle calf", batch_produced_date: "2026-12-15" },
      { id: 2, product_id: 1, product_name: "Milk", quantity: 0.15, reason: "Personal use", batch_produced_date: "2026-12-16", auto_remainder: true },
    ];
    try {
      const { default: StoreProducts } = await import("./StoreProducts");
      render(
        <MemoryRouter>
          <StoreProducts />
        </MemoryRouter>,
      );
      await screen.findByText("Taken out of stock");
      expect(screen.queryByText("Discarded")).toBeNull();
      expect(screen.getByText("Fed to bottle calf")).toBeTruthy();
      expect(screen.getByText(/left over, short of a jar/)).toBeTruthy();
      // Only the automatic row says so.
      expect(screen.getAllByText(/left over, short of a jar/)).toHaveLength(1);
    } finally {
      discardRows = [];
    }
  });
});

describe("Products page · adding milk", () => {
  const openMilk = async () => {
    const { default: StoreProducts } = await import("./StoreProducts");
    render(
      <MemoryRouter>
        <StoreProducts />
      </MemoryRouter>,
    );
    await screen.findAllByText("Milk");
  };
  const addBatch = (qty: string) => {
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: qty } });
    fireEvent.click(screen.getByRole("button", { name: "Add batch" }));
  };

  it("credits milk to the only cow milking, the same way the Milkings page does", async () => {
    herd = [cow("p1", "Patience"), cow("h1", "Heifer")];
    lactationRows = [milking("p1")];
    await openMilk();
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1.5" } });
    expect(screen.getByText(/Credited to Patience, the only cow milking/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add batch" }));
    await vi.waitFor(() => expect(recordMilkings).toHaveBeenCalledTimes(1));
    expect(recordMilkings.mock.calls[0][0]).toMatchObject({
      farmId: "farm-1",
      businessId: 5,
      productId: 1,
      entries: [{ animalId: "p1", quantity: 1.5 }],
    });
    // Not as stock no cow is credited for.
    expect(addInventoryBatch).not.toHaveBeenCalled();
  });

  it("warns that milk typed as one amount isn't credited when several cows are milking", async () => {
    herd = [cow("p1", "Patience"), cow("d1", "Daisy")];
    lactationRows = [milking("p1"), milking("d1")];
    await openMilk();
    addBatch("3");
    expect(screen.getByText(/won't be credited to any cow/)).toBeTruthy();
    await vi.waitFor(() => expect(addInventoryBatch).toHaveBeenCalledTimes(1));
    expect(recordMilkings).not.toHaveBeenCalled();
  });

  it("adds plain stock, with nothing said about cows, when nobody is milking", async () => {
    await openMilk();
    addBatch("2");
    expect(screen.queryByText(/Credited to|won't be credited/)).toBeNull();
    await vi.waitFor(() => expect(addInventoryBatch).toHaveBeenCalledTimes(1));
    expect(recordMilkings).not.toHaveBeenCalled();
  });
});
