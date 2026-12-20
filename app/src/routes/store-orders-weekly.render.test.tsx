// @vitest-environment jsdom
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const zoneBefore = env.TZ;
env.TZ = "America/Chicago";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Collecting a reservation that is really the customer's weekly pickup.
 *
 * Chris has a weekly order (Sundays, his own jars). He reserved the same
 * amount in the shop on Saturday, and Sunday's pickup was recorded against
 * that reservation as a one-off: 12 of the farm's jars were counted against
 * him and the weekly order's week stayed open.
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

let orderQty = 6;
const completePickup = vi.fn(async (_i: unknown) => undefined);
vi.mock("../lib/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/orders")>()),
  notifyOrderPlaced: vi.fn(async () => undefined),
  fetchOrders: vi.fn(async () => [
    {
      id: 4786, customer_id: "chris", product_id: 1, quantity: orderQty, status: "reserved",
      reserved_date: "2026-12-12T23:04:25Z", picked_up_date: null, cancelled_date: null, unit_price: null,
      total_cost: null, amount_paid: null, payment_method: null, business_id: 5,
    },
  ]),
  fetchCustomers: vi.fn(async () => [
    { id: "chris", first_name: "Chris", last_name: "Zignego", email: "c@example.com", phone: null, role: "buyer", archived_at: null, created_at: "2026-12-01T00:00:00Z", has_login: true },
  ]),
  completePickup: (i: unknown) => completePickup(i),
}));
vi.mock("../lib/payment-methods", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/payment-methods")>()),
  fetchPaymentMethods: vi.fn(async () => [{ code: "Cash", label: "Cash", active: true, sort_order: 10, business_id: 5 }]),
}));
vi.mock("../lib/store-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store-data")>()),
  fetchStoreData: vi.fn(async () => ({
    products: [{ id: 1, name: "Milk", unit: "gallon", price: 10, forecast_override: null, jars_per_unit: 2, onHand: 10, claimed: 6, openToShop: 4, batches: [] }],
    discards: [],
    production: [],
  })),
}));

let schedules: Record<string, unknown>[] = [];
const collectAsWeekly = vi.fn(async (_i: Record<string, unknown>) => "2026-12-13");
vi.mock("../lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/schedules")>()),
  fetchSchedules: vi.fn(async () => schedules),
  collectAsWeekly: (i: Record<string, unknown>) => collectAsWeekly(i),
}));

const weeklyOrder = {
  id: 257, customer_id: "chris", product_id: 1, quantity: 6, day: "Sunday", start_date: "2026-12-13",
  skipped_dates: [], fulfilled_dates: [], cancelled_at: null, business_id: 5, note: "", own_jars: true,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Sunday 13 December, 2:18 pm Central.
  vi.setSystemTime(new Date("2026-12-13T20:18:00Z"));
  orderQty = 6;
  schedules = [weeklyOrder];
  completePickup.mockClear();
  collectAsWeekly.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
afterAll(() => {
  if (zoneBefore === undefined) delete env.TZ;
  else env.TZ = zoneBefore;
});

const openPickup = async () => {
  const { default: StoreOrders } = await import("./StoreOrders");
  render(
    <MemoryRouter>
      <StoreOrders />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "picked up" }));
};
const weeklyBox = () => screen.queryByLabelText(/weekly pickup for/) as HTMLInputElement | null;
const complete = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Complete" }));
  });
};

describe("Collecting a reservation from a customer with a weekly order", () => {
  it("offers it as this week's weekly pickup, ticked when it's the weekly amount", async () => {
    await openPickup();
    expect(weeklyBox()).toBeTruthy();
    expect(screen.getByText(/This is Chris's weekly pickup for Sun, Dec 13 \(6 gallon every Sunday, their own jars\)/)).toBeTruthy();
    expect(weeklyBox()!.checked).toBe(true);
  });

  it("records it as the weekly pickup, so own jars apply and the week is closed", async () => {
    await openPickup();
    await complete();
    expect(collectAsWeekly).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 4786, scheduleId: 257, finalQuantity: 6, paymentMethod: "Cash", amountPaid: 60 }),
    );
    expect(completePickup).not.toHaveBeenCalled();
    expect(await screen.findByText(/collected as Chris's weekly pickup for Sun, Dec 13, in their own jars/)).toBeTruthy();
  });

  it("is a one-off when the box is unticked", async () => {
    await openPickup();
    fireEvent.click(weeklyBox()!);
    await complete();
    expect(completePickup).toHaveBeenCalledTimes(1);
    expect(collectAsWeekly).not.toHaveBeenCalled();
  });

  it("starts unticked for a different amount, which may be an extra", async () => {
    orderQty = 2;
    await openPickup();
    expect(weeklyBox()!.checked).toBe(false);
  });

  it("isn't offered when the week was already picked up, or there's no weekly order", async () => {
    schedules = [{ ...weeklyOrder, fulfilled_dates: ["2026-12-13"] }];
    await openPickup();
    expect(weeklyBox()).toBeNull();
    cleanup();
    schedules = [];
    await openPickup();
    expect(weeklyBox()).toBeNull();
  });
});
