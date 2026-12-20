// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isWalkUpWeekly, undoPickupWords, type RealOrder } from "../lib/orders";

/**
 * Undo pickup (092).
 *
 * Marking the wrong order picked up was only fixable in the database: Joe's
 * order was marked collected when he hadn't come, and putting it back meant
 * reversing the books line, the cow's credit, his jars and the stock by
 * hand. The Orders page now does it, says what will change first, and offers
 * it straight after a pickup — when a wrong row is usually noticed.
 */

const business = { id: 5, name: "Suchomski Family Farm", type: "farm" };
vi.mock("../lib/workspace", () => ({
  useWorkspace: () => ({
    loading: false, error: null, businesses: [business], business, modules: ["store"], farmId: "farm-1",
    role: "owner", userId: "u1", migrated: true, setBusinessId: vi.fn(),
  }),
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../lib/auth", () => ({
  useAuth: () => ({ session: { user: { id: "u1" } }, loading: false }),
  signOut: vi.fn(),
}));

const order = (over: Partial<RealOrder> & { id: number }): RealOrder => ({
  customer_id: "joe", product_id: 1, quantity: 1, status: "reserved",
  reserved_date: "2026-12-16T23:43:39Z", picked_up_date: null, cancelled_date: null,
  unit_price: null, total_cost: null, amount_paid: null, payment_method: null, business_id: 5,
  schedule_id: null, fulfilled_week: null, ...over,
});

/** Joe's, collected by mistake and paid by Venmo. */
const joes = order({
  id: 4791, status: "completed", picked_up_date: "2026-12-20T16:35:58Z",
  unit_price: 10, total_cost: 10, amount_paid: 10, payment_method: "Venmo",
});
/** Chris's weekly pickup, handed over with no reservation behind it. */
const walkUp = order({
  id: 4797, customer_id: "chris", quantity: 6, status: "completed", schedule_id: 257, fulfilled_week: "2026-12-20",
  reserved_date: "2026-12-20T18:00:00Z", picked_up_date: "2026-12-20T18:00:00Z",
  unit_price: 10, total_cost: 60, amount_paid: 60, payment_method: "Cash",
});
/** A reservation still waiting. */
const waiting = order({ id: 4800, customer_id: "ava", reserved_date: "2026-12-19T15:00:00Z" });

let orders: RealOrder[] = [];
const notifyOrderPlaced = vi.fn(async (_id: number) => undefined);
const reserveFor = vi.fn(async (_i: unknown) => 4810);
const undoPickup = vi.fn(async (_id: number): Promise<"reserved" | "cancelled"> => "reserved");
const completePickup = vi.fn(async (i: { orderId: number }) => {
  orders = orders.map((o) =>
    o.id === i.orderId
      ? { ...o, status: "completed", picked_up_date: "2026-12-20T17:00:00Z", amount_paid: 10, payment_method: "Cash" }
      : o,
  );
});
vi.mock("../lib/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/orders")>()),
  notifyOrderPlaced: (id: number) => notifyOrderPlaced(id),
  reserveFor: (i: unknown) => reserveFor(i),
  fetchOrders: vi.fn(async () => orders),
  fetchCustomers: vi.fn(async () =>
    [
      ["joe", "Joe", "Suchomski"],
      ["chris", "Chris", "Zignego"],
      ["ava", "Ava", "Suchomski"],
    ].map(([id, first_name, last_name]) => ({
      id, first_name, last_name, email: `${id}@example.com`, phone: null, role: "buyer", archived_at: null,
      created_at: "2026-12-01T00:00:00Z", has_login: true,
    })),
  ),
  undoPickup: (id: number) => undoPickup(id),
  completePickup: (i: { orderId: number }) => completePickup(i),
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
  orders = [joes, walkUp, waiting];
  undoPickup.mockReset();
  undoPickup.mockResolvedValue("reserved");
  completePickup.mockClear();
});
afterEach(cleanup);

const mount = async () => {
  const { default: StoreOrders } = await import("./StoreOrders");
  render(
    <MemoryRouter>
      <StoreOrders />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "show" });
};
const showFinished = () => fireEvent.click(screen.getByRole("button", { name: "show" }));

describe("Undo pickup on a finished order", () => {
  it("is offered on picked-up orders only", async () => {
    orders = [joes, order({ id: 4792, status: "cancelled", cancelled_date: "2026-12-17T00:01:46Z" })];
    await mount();
    showFinished();
    expect(screen.getByRole("button", { name: "undo pickup of order 4791" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "undo pickup of order 4792" })).toBeNull();
  });

  it("says what will change before anything does, and Keep it leaves it alone", async () => {
    await mount();
    showFinished();
    fireEvent.click(screen.getByRole("button", { name: "undo pickup of order 4791" }));

    const panel = screen.getByRole("group", { name: "Undo pickup of order 4791" });
    expect(within(panel).getByText("Undo Joe's pickup of 1 gallon of Milk?")).toBeTruthy();
    expect(within(panel).getByText(/goes back to waiting for pickup, with its milk held for Joe again/)).toBeTruthy();
    expect(within(panel).getByText("The $10.00 Venmo payment comes out of the books.")).toBeTruthy();
    expect(within(panel).getByText(/jars it counted out come off Joe's count/)).toBeTruthy();
    expect(undoPickup).not.toHaveBeenCalled();

    fireEvent.click(within(panel).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("group", { name: "Undo pickup of order 4791" })).toBeNull();
    expect(undoPickup).not.toHaveBeenCalled();
  });

  it("undoes it, and says the order is waiting again", async () => {
    await mount();
    showFinished();
    fireEvent.click(screen.getByRole("button", { name: "undo pickup of order 4791" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo pickup" }));
    });
    expect(undoPickup).toHaveBeenCalledWith(4791);
    expect(await screen.findByText(/Order 4791 is waiting for Joe again/)).toBeTruthy();
  });

  it("says a walk-up weekly pickup is cancelled, and its week due again", async () => {
    undoPickup.mockResolvedValue("cancelled");
    await mount();
    showFinished();
    fireEvent.click(screen.getByRole("button", { name: "undo pickup of order 4797" }));
    const panel = screen.getByRole("group", { name: "Undo pickup of order 4797" });
    expect(within(panel).getByText(/weekly pickup with no reservation, so the order is cancelled/)).toBeTruthy();
    expect(within(panel).getByText("That week of Chris's weekly order is due again.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "Undo pickup" }));
    });
    expect(await screen.findByText(/order 4797 is cancelled and the stock is back on the shelf/)).toBeTruthy();
  });

  it("shows why when the database refuses", async () => {
    undoPickup.mockRejectedValue(new Error("That order isn't picked up, so there's nothing to undo."));
    await mount();
    showFinished();
    fireEvent.click(screen.getByRole("button", { name: "undo pickup of order 4791" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo pickup" }));
    });
    expect(await screen.findByText("That order isn't picked up, so there's nothing to undo.")).toBeTruthy();
  });
});

describe("Right after marking an order picked up", () => {
  it("offers the undo straight away, without opening Finished", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "picked up" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Complete" }));
    });
    expect(completePickup).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Ava's 1 gallon of Milk \(#4800\) is marked picked up\. Wrong order\?/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "undo pickup" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo pickup" }));
    });
    expect(undoPickup).toHaveBeenCalledWith(4800);
  });
});

describe("Reserving for someone", () => {
  it("sends the customer a confirmation of the order placed for them", async () => {
    notifyOrderPlaced.mockClear();
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Reserve for someone" }));
    fireEvent.change(screen.getByLabelText("Customer"), { target: { value: "joe" } });
    fireEvent.change(screen.getByLabelText("Product"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
    });
    expect(reserveFor).toHaveBeenCalledWith({ productId: 1, quantity: 1, customerId: "joe" });
    expect(notifyOrderPlaced).toHaveBeenCalledWith(4810);
    expect(await screen.findByText("Order 4810 reserved. Joe is being emailed a confirmation.")).toBeTruthy();
  });
});

describe("Reserving for someone, double-tapped", () => {
  it("places one order, not two", async () => {
    reserveFor.mockClear();
    let finish!: (id: number) => void;
    reserveFor.mockImplementationOnce(() => new Promise<number>((resolve) => (finish = resolve)));
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Reserve for someone" }));
    fireEvent.change(screen.getByLabelText("Customer"), { target: { value: "joe" } });
    fireEvent.change(screen.getByLabelText("Product"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1" } });
    const button = screen.getByRole("button", { name: "Reserve" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(reserveFor).toHaveBeenCalledTimes(1);
    await act(async () => finish(4811));
    expect(await screen.findByText(/Order 4811 reserved/)).toBeTruthy();
    expect(reserveFor).toHaveBeenCalledTimes(1);
  });
});

describe("undoPickupWords and isWalkUpWeekly", () => {
  it("tells a walk-up weekly pickup from a reservation collected as the weekly one", () => {
    expect(isWalkUpWeekly(walkUp)).toBe(true);
    // Reserved first, collected later: there was an order before the pickup.
    expect(isWalkUpWeekly({ ...walkUp, reserved_date: "2026-12-19T15:22:13Z" })).toBe(false);
    expect(isWalkUpWeekly(joes)).toBe(false);
  });

  it("leaves the books line out when nothing was paid", () => {
    const words = undoPickupWords({ ...joes, amount_paid: null, payment_method: null }, { customer: "Joe", product: "Milk", unit: "gallon" });
    expect(words.changes.some((l) => l.includes("books"))).toBe(false);
  });
});
