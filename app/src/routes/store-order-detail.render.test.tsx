// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RealOrder } from "../lib/orders";

/**
 * Order details (094). An order on Orders was a row with no way in: when it
 * was placed, by whom, whether the emails went, where its milk came from —
 * all recorded, none of it shown. A customer's name now opens the order, and
 * the order's own address (?order=) opens it from a link.
 */

const business = { id: 5, name: "Suchomski Family Farm", type: "farm" };
vi.mock("../lib/workspace", () => ({
  useWorkspace: () => ({
    loading: false, error: null, businesses: [business], business, modules: ["store"], farmId: "farm-1",
    role: "owner", userId: "owner-1", migrated: true, setBusinessId: vi.fn(),
  }),
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../lib/auth", () => ({
  useAuth: () => ({ session: { user: { id: "owner-1" } }, loading: false }),
  signOut: vi.fn(),
}));

const order = (over: Partial<RealOrder> & { id: number }): RealOrder => ({
  customer_id: "joe", product_id: 1, quantity: 1, status: "reserved",
  reserved_date: "2026-12-16T23:43:39Z", picked_up_date: null, cancelled_date: null,
  unit_price: null, total_cost: null, amount_paid: null, payment_method: null, business_id: 5,
  schedule_id: null, fulfilled_week: null, ...over,
});

const joes = order({
  id: 4791, status: "completed", placed_by: "joe", picked_up_by: "owner-1",
  owner_notified_at: "2026-12-16T23:43:41Z", customer_notified_at: "2026-12-16T23:43:42Z",
  picked_up_date: "2026-12-20T16:35:58Z", unit_price: 10, total_cost: 10, amount_paid: 10, payment_method: "Venmo",
  added_from: "2026-12-06", added_to: "2026-12-07",
});
const avas = order({ id: 4800, customer_id: "ava", placed_by: "owner-1", reserved_date: "2026-12-19T15:00:00Z" });

let orders: RealOrder[] = [];
const cancelOrder = vi.fn(async (_id: number) => undefined);
vi.mock("../lib/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/orders")>()),
  fetchOrders: vi.fn(async () => orders),
  fetchCustomers: vi.fn(async () => [
    { id: "joe", first_name: "Joe", last_name: "Suchomski", email: "joe@example.com", phone: "3125550177", role: "buyer", archived_at: null, created_at: "2026-12-01T00:00:00Z", has_login: true },
    { id: "ava", first_name: "Ava", last_name: "Suchomski", email: "ava@example.com", phone: null, role: "buyer", archived_at: null, created_at: "2026-12-01T00:00:00Z", has_login: true },
  ]),
  cancelOrder: (id: number) => cancelOrder(id),
  notifyOrderPlaced: vi.fn(async () => undefined),
}));
const fetchOrderDraws = vi.fn(async (_id: number) => [
  { produced_date: "2026-12-06", quantity: 0.5 },
  { produced_date: "2026-12-07", quantity: 0.5 },
]);
vi.mock("../lib/order-detail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/order-detail")>()),
  fetchOrderDraws: (id: number) => fetchOrderDraws(id),
}));
vi.mock("../lib/farm-people", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/farm-people")>()),
  fetchPeople: vi.fn(async () => [{ userId: "owner-1", role: "owner", addedAt: "2026-08-04", name: "Chris Suchomski", email: null }]),
}));
vi.mock("../lib/payment-methods", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/payment-methods")>()),
  fetchPaymentMethods: vi.fn(async () => [{ code: "Cash", label: "Cash", active: true, sort_order: 10, business_id: 5 }]),
}));
vi.mock("../lib/store-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store-data")>()),
  fetchStoreData: vi.fn(async () => ({
    products: [{ id: 1, name: "Milk", unit: "gallon", price: 10, forecast_override: null, jars_per_unit: 2, onHand: 10, claimed: 1, openToShop: 9, batches: [] }],
    discards: [],
    production: [],
  })),
}));
vi.mock("../lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/schedules")>()),
  fetchSchedules: vi.fn(async () => []),
}));

beforeEach(() => {
  orders = [joes, avas];
  cancelOrder.mockClear();
  fetchOrderDraws.mockClear();
});
afterEach(cleanup);

const mount = async (path = "/store/orders") => {
  const { default: StoreOrders } = await import("./StoreOrders");
  render(
    <MemoryRouter initialEntries={[path]}>
      <StoreOrders />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "show" });
};
const dialog = () => screen.getByRole("dialog");

describe("Opening an order", () => {
  it("opens from the customer's name, and says what happened and who did it", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "show" }));
    fireEvent.click(screen.getByRole("button", { name: "Open order 4791, Joe Suchomski" }));

    const d = dialog();
    expect(within(d).getByRole("heading", { name: "Joe Suchomski" })).toBeTruthy();
    expect((within(d).getByRole("link", { name: "Joe Suchomski" }) as HTMLAnchorElement).getAttribute("href")).toBe(
      "/store/customers/joe",
    );
    expect(within(d).getByText(/1 gallon of Milk · \$10\.00/)).toBeTruthy();
    expect(within(d).getByText("Placed by Joe, in the shop")).toBeTruthy();
    expect(within(d).getByText("Order email sent to the farm")).toBeTruthy();
    expect(within(d).getByText("Confirmation emailed to Joe")).toBeTruthy();
    expect(within(d).getByText("Picked up, marked by you")).toBeTruthy();
    expect(within(d).getByText("1 gallon · Paid $10.00 Venmo")).toBeTruthy();
    // Where the milk came from, day by day.
    expect(await within(d).findByText("0.5 gallon from Sun, Dec 6 · 0.5 gallon from Mon, Dec 7")).toBeTruthy();
    expect(fetchOrderDraws).toHaveBeenCalledWith(4791);
    // How to reach them, the phone the same way however it was typed.
    expect((within(d).getByRole("link", { name: "(312) 555-0177" }) as HTMLAnchorElement).href).toBe("tel:+13125550177");
    expect((within(d).getByRole("link", { name: "joe@example.com" }) as HTMLAnchorElement).href).toBe("mailto:joe@example.com");
  });

  it("opens straight from its address, the way the order email links to it", async () => {
    await mount("/store/orders?order=4800");
    const d = dialog();
    expect(within(d).getByText("Placed by you for Ava")).toBeTruthy();
    expect(within(d).getByText(/about \$10\.00 at today's price/)).toBeTruthy();
    expect(within(d).getByText(/Held from what's on the shelf/)).toBeTruthy();
  });

  it("closes with close, and with Escape", async () => {
    await mount("/store/orders?order=4800");
    fireEvent.click(within(dialog()).getByRole("button", { name: "close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open order 4800, Ava Suchomski" }));
    expect(dialog()).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so for an order that isn't on this farm's list", async () => {
    await mount("/store/orders?order=999");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(/Order #999 isn't on this farm's list/)).toBeTruthy();
  });
});

describe("Acting on an opened order", () => {
  it("marks a waiting order picked up from the list's own form", async () => {
    await mount("/store/orders?order=4800");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Mark picked up" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Complete" })).toBeTruthy();
  });

  it("cancels a waiting order", async () => {
    await mount("/store/orders?order=4800");
    await act(async () => {
      fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel order" }));
    });
    expect(cancelOrder).toHaveBeenCalledWith(4800);
  });

  it("asks before undoing a pickup, inside the order", async () => {
    await mount("/store/orders?order=4791");
    // With the finished list open behind it, where the same prompt can show.
    fireEvent.click(screen.getByRole("button", { name: "show" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Undo pickup…" }));
    const confirm = within(dialog()).getByRole("group", { name: "Undo pickup of order 4791" });
    expect(within(confirm).getByText("The $10.00 Venmo payment comes out of the books.")).toBeTruthy();
    // Shown once, in the order — not again in the list behind it.
    expect(screen.getAllByRole("group", { name: "Undo pickup of order 4791" })).toHaveLength(1);
  });
});
