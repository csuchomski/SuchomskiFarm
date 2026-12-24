// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

/**
 * Products: a card for each, with what's in stock, reserved, available and
 * what it's worth; a new product with its icon; and the way into each
 * product's own page.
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

const createProduct = vi.fn(async (_b: number, _d: unknown) => ({ id: 77, name: "Ribeye", unit: "pound", price: 18.5, forecast_override: null }));

vi.mock("../lib/store-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store-data")>()),
  createProduct: (b: number, d: unknown) => createProduct(b, d),
  fetchStoreData: vi.fn(async () => ({
    products: [
      { id: 1, name: "Milk", unit: "gallon", price: 10, forecast_override: null, icon: "Milk", type_code: "milk",
        onHand: 4, claimed: 1, openToShop: 3, batches: [] },
      { id: 3, name: "Eggs", unit: "dozen", price: 7, forecast_override: null, icon: "Egg", type_code: "eggs", hide_when_empty: true,
        onHand: 0, claimed: 0, openToShop: 0, batches: [] },
      { id: 4, name: "Ribeye", unit: "pound", price: 18.5, forecast_override: null, icon: null, type_code: "meat",
        onHand: 12, claimed: 2, openToShop: 10, batches: [] },
    ],
    discards: [],
    production: [],
  })),
}));

let schedules: unknown[] = [];
vi.mock("../lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/schedules")>()),
  fetchSchedules: vi.fn(async () => schedules),
}));

afterEach(() => {
  schedules = [];
  cleanup();
  createProduct.mockClear();
});

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname}</div>;
}

const mount = async (at = "/store/products") => {
  const { default: StoreProducts } = await import("./StoreProducts");
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/store/products" element={<StoreProducts />} />
        <Route path="/store/products/:id" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
};
const card = async (name: string) => within(await screen.findByRole("link", { name }));

describe("Products · cards", () => {
  it("shows each product's stock, reserved, available, price and value", async () => {
    await mount();
    const milk = await card("Milk");
    expect(milk.getByText("$10 / gal")).toBeTruthy();
    expect(milk.getByText("Reserved 1")).toBeTruthy();
    expect(milk.getByText("Available 3")).toBeTruthy();
    expect(milk.getByText("$40.00")).toBeTruthy();
    const milkCard = (await screen.findByRole("link", { name: "Milk" })) as HTMLElement;
    expect(milkCard.querySelector(".product-card__stock")!.textContent).toBe("4 gal");

    const beef = await card("Ribeye");
    expect(beef.getByText("$18.50 / lb")).toBeTruthy();
    expect(beef.getByText("$222.00")).toBeTruthy();
  });

  it("counts a weekly pickup coming up as reserved", async () => {
    const { todayLocal } = await import("../lib/local-time");
    const { WEEKDAYS } = await import("../lib/schedules");
    schedules = [{ id: 1, customer_id: "c", product_id: 1, quantity: 2, start_date: null, skipped_dates: [], fulfilled_dates: [],
      day: WEEKDAYS[new Date(`${todayLocal()}T00:00:00Z`).getUTCDay()], cancelled_at: null, business_id: 5, note: "", own_jars: false }];
    await mount();
    const milk = await card("Milk");
    expect(milk.getByText("Reserved 3")).toBeTruthy();
    expect(milk.getByText("Available 1")).toBeTruthy();
  });

  it("draws reserved and available as shares of the stock", async () => {
    await mount();
    const milk = (await screen.findByRole("link", { name: "Milk" })) as HTMLElement;
    const bar = milk.querySelector(".stock-bar")!;
    expect((bar.querySelector(".stock-bar__reserved") as HTMLElement).style.width).toBe("25%");
    expect((bar.querySelector(".stock-bar__available") as HTMLElement).style.width).toBe("75%");
  });

  it("says nothing is worth anything when nothing's in stock", async () => {
    await mount();
    const eggs = await card("Eggs");
    expect(eggs.getByText("—")).toBeTruthy();
  });

  it("says which are hidden in the store right now", async () => {
    await mount();
    expect((await card("Eggs")).getByText("Hidden in store")).toBeTruthy();
    expect((await card("Milk")).queryByText("Hidden in store")).toBeNull();
  });

  it("gives each its icon: its own, an old name for one, or one worked out from what it is", async () => {
    await mount();
    const icon = async (name: string) =>
      ((await screen.findByRole("link", { name })) as HTMLElement).querySelector("svg")!.getAttribute("data-icon");
    expect(await icon("Milk")).toBe("milk");
    expect(await icon("Eggs")).toBe("eggs");
    expect(await icon("Ribeye")).toBe("beef");
  });

  it("opens a product's page", async () => {
    await mount();
    fireEvent.click(await screen.findByRole("link", { name: "Ribeye" }));
    expect(screen.getByTestId("where").textContent).toBe("/store/products/4");
  });

  it("sends the search box's old address for a product to its page", async () => {
    await mount("/store/products?product=3");
    expect((await screen.findByTestId("where")).textContent).toBe("/store/products/3");
  });

  it("points Forecast at the forecast page", async () => {
    await mount();
    await screen.findByRole("link", { name: "Milk" });
    // The page's own button, besides the menu's.
    const button = screen.getByRole("button", { name: "Forecast" });
    expect(button.closest("a")!.getAttribute("href")).toBe("/store/forecast");
  });
});

describe("Products · a new product", () => {
  const form = () => within(screen.getByRole("region", { name: "New product" }));

  it("picks its icon from its name until one is chosen, and saves the one chosen", async () => {
    await mount();
    await screen.findByRole("link", { name: "Milk" });
    fireEvent.click(screen.getByRole("button", { name: "+ Product" }));

    const pressed = () => form().getByRole("radio", { checked: true }).getAttribute("aria-label");
    expect(pressed()).toBe("Other");
    fireEvent.change(form().getByLabelText("Name"), { target: { value: "Pork chops" } });
    expect(pressed()).toBe("Pork");

    fireEvent.click(form().getByRole("radio", { name: "Chicken" }));
    expect(pressed()).toBe("Chicken");

    const save = form().getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // no unit yet
    fireEvent.change(form().getByLabelText("Unit"), { target: { value: "pound" } });
    fireEvent.change(form().getByLabelText("Price / unit"), { target: { value: "9" } });
    fireEvent.click(save);

    await vi.waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1));
    expect(createProduct.mock.calls[0]).toEqual([
      5,
      { name: "Pork chops", unit: "pound", price: "9", forecastOverride: "", typeCode: "", icon: "chicken", hideWhenEmpty: false },
    ]);
    // On to the new product's page.
    expect((await screen.findByTestId("where")).textContent).toBe("/store/products/77");
  });

  it("offers every icon", async () => {
    await mount();
    await screen.findByRole("link", { name: "Milk" });
    fireEvent.click(screen.getByRole("button", { name: "+ Product" }));
    const { PRODUCT_ICONS } = await import("../lib/product-icons");
    expect(form().getAllByRole("radio")).toHaveLength(PRODUCT_ICONS.length);
  });

  it("closes with Cancel", async () => {
    await mount();
    await screen.findByRole("link", { name: "Milk" });
    fireEvent.click(screen.getByRole("button", { name: "+ Product" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "New product" })).toBeNull();
  });
});
