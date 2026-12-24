// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The shop's three tabs. They existed before this as inert divs at the
 * bottom of the page — three labels that looked like navigation and did
 * nothing, with `activeTab` a prop nobody ever passed. Nothing failed;
 * they simply weren't wired, which is the class of thing a unit test can't
 * see and a render test can.
 */

vi.mock("../lib/auth", () => ({
  useAuth: () => ({ session: { user: { id: "u1", email: "meghan@example.com" } }, loading: false }),
  signOut: vi.fn(),
}));

const products = [
  // Milk goes home in the farm's jars, two to the gallon; eggs don't.
  { id: 1, name: "Milk", unit: "gallon", price: 10, business_id: 5, available: 4, type_code: "milk", jars_per_unit: 2 as number | null },
  { id: 3, name: "Eggs", unit: "dozen", price: 7, business_id: 5, available: 0, type_code: "eggs", jars_per_unit: null as number | null },
];

/**
 * What public.schedule_capacity returns, per product. Milk grows through the
 * week as production lands; Friday is deliberately flat at 0.3 — under a
 * single half gallon, so that day has nothing to offer at all.
 */
const capacity: Record<number, { weekday: string; pickupDate: string; available: number }[]> = {
  1: [
    { weekday: "Saturday", pickupDate: "2026-08-08", available: 2 },
    { weekday: "Sunday", pickupDate: "2026-08-09", available: 3.2 },
    { weekday: "Monday", pickupDate: "2026-08-10", available: 6 },
    { weekday: "Tuesday", pickupDate: "2026-08-11", available: 6 },
    { weekday: "Wednesday", pickupDate: "2026-08-12", available: 6 },
    { weekday: "Thursday", pickupDate: "2026-08-13", available: 1.5 },
    { weekday: "Friday", pickupDate: "2026-08-14", available: 0.3 },
  ],
  3: [
    { weekday: "Saturday", pickupDate: "2026-08-08", available: 1 },
    { weekday: "Sunday", pickupDate: "2026-08-09", available: 1.4 },
    { weekday: "Monday", pickupDate: "2026-08-10", available: 1.8 },
    { weekday: "Tuesday", pickupDate: "2026-08-11", available: 2.2 },
    { weekday: "Wednesday", pickupDate: "2026-08-12", available: 2.7 },
    { weekday: "Thursday", pickupDate: "2026-08-13", available: 3.1 },
    { weekday: "Friday", pickupDate: "2026-08-14", available: 3.5 },
  ],
};

const fetchScheduleCapacity = vi.fn(async (productId: number) => capacity[productId] ?? null);
type CreateInput = Parameters<typeof import("../lib/schedules").createSchedule>[0];
const createSchedule = vi.fn(async (_input: CreateInput) => ({}) as never);

const orders = [
  {
    id: 12,
    product_id: 1,
    quantity: 2,
    status: "reserved",
    reserved_date: "2026-08-05T12:00:00Z",
    picked_up_date: null,
    cancelled_date: null,
    unit_price: 10,
    total_cost: 20,
    amount_paid: null,
    payment_method: null,
  },
  {
    id: 9,
    product_id: 1,
    quantity: 1.5,
    status: "completed",
    reserved_date: "2026-06-10T00:00:00Z",
    picked_up_date: "2026-06-24T17:00:00Z",
    cancelled_date: null,
    unit_price: 10,
    total_cost: 15,
    amount_paid: 15,
    payment_method: "Cash",
  },
  // Same day as order 9, so one heading covers two rows and has a subtotal
  // worth showing. Reserved earlier than 9 but collected the same day —
  // grouping goes on when it finished, not when it was reserved.
  {
    id: 10,
    product_id: 3,
    quantity: 1,
    status: "completed",
    reserved_date: "2026-06-02T00:00:00Z",
    picked_up_date: "2026-06-24T20:00:00Z",
    cancelled_date: null,
    unit_price: 7,
    total_cost: 7,
    amount_paid: 7,
    payment_method: "Venmo",
  },
  // Collected, part paid — $20 of milk against $12 handed over.
  {
    id: 8,
    product_id: 1,
    quantity: 2,
    status: "completed",
    reserved_date: "2026-06-01T00:00:00Z",
    picked_up_date: "2026-06-03T17:00:00Z",
    cancelled_date: null,
    unit_price: 10,
    total_cost: 20,
    amount_paid: 12,
    payment_method: "Check",
  },
  // Collected before the store priced anything. Four real orders look like
  // this, and "$0.00" would be a claim rather than a blank.
  {
    id: 7,
    product_id: 1,
    quantity: 4,
    status: "completed",
    reserved_date: "2026-05-01T00:00:00Z",
    picked_up_date: "2026-05-02T17:00:00Z",
    cancelled_date: null,
    unit_price: null,
    total_cost: null,
    amount_paid: null,
    payment_method: null,
  },
  {
    id: 6,
    product_id: 3,
    quantity: 1,
    status: "cancelled",
    reserved_date: "2026-05-20T00:00:00Z",
    picked_up_date: null,
    cancelled_date: "2026-05-21T17:00:00Z",
    unit_price: null,
    total_cost: null,
    amount_paid: null,
    payment_method: null,
  },
];

/** The farms the signed-in person works on. None: a customer. */
let myFarmIds = new Set<number>();

/** Other farms' products, for the tests that need more than one farm. */
let otherFarms: typeof products = [];
const FARM_NAMES: [number, string][] = [
  [5, "Suchomski Family Farm"],
  [13, "Rocky Ridge Farm"],
  [31, "Grassway Organics"],
];

vi.mock("../lib/customer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/customer")>()),
  fetchShop: vi.fn(async () => [...products, ...otherFarms]),
  fetchShopFarmNames: vi.fn(async (ids: number[]) => new Map(FARM_NAMES.filter(([id]) => ids.includes(id)))),
  fetchMyOrders: vi.fn(async () => orders),
  fetchMyFarmIds: vi.fn(async () => myFarmIds),
  fetchProfile: vi.fn(async () =>
    noProfile
      ? null
      : {
          id: "u1",
          first_name: "Meghan",
          last_name: "Suchomski",
          email: "meghan@example.com",
          phone: "555-0100",
          role: "buyer",
          deleted_at: deletedAt,
        },
  ),
  updateMyDetails: (...args: unknown[]) => updateMyDetails(...args),
  reserve: (input: unknown) => reserve(input),
  // Deleting marks the account; the next read of the profile says so.
  deleteMyAccount: () =>
    deleteMyAccount().then(() => {
      deletedAt = "2026-12-05T15:00:00Z";
    }),
  restoreMyAccount: () =>
    restoreMyAccount().then(() => {
      deletedAt = null;
    }),
}));

/** Where the customer stands with each farm's store (082), by business id.
 *  Approved at every farm in these fixtures unless a test says otherwise. */
let myAccess: Map<number, "pending" | "approved" | "declined"> | null = new Map<number, "pending" | "approved" | "declined">([
  [5, "approved"],
  [13, "approved"],
  [31, "approved"],
]);
const requestStoreAccess = vi.fn(async (_businessId: number) => "pending" as const);
vi.mock("../lib/store-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store-access")>()),
  // Null: the read fails.
  fetchMyStoreAccess: vi.fn(async () => {
    if (myAccess === null) throw new Error("store_access: unreachable");
    return myAccess;
  }),
  requestStoreAccess: (businessId: number) => requestStoreAccess(businessId),
}));

/** When the signed-in customer deleted their account, or null. */
let deletedAt: string | null = null;
/** A login whose profile row is gone. */
let noProfile = false;
const updateMyDetails = vi.fn(async (..._args: unknown[]) => undefined);
const deleteMyAccount = vi.fn(async () => undefined);
const restoreMyAccount = vi.fn(async () => undefined);

/**
 * Two standing orders, pinned to the day the test actually runs rather than
 * to a literal weekday: one due today (inside the three-day hold, so
 * collectable) and one four days out (outside it, so not). Faking the clock
 * would be the other way to do this, and it fights the async render.
 */
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const todayIso = new Date().toISOString().slice(0, 10);
const todayIndex = new Date(`${todayIso}T00:00:00Z`).getUTCDay();

const scheduleBase = {
  customer_id: "u1",
  product_id: 1,
  start_date: null,
  skipped_dates: [],
  fulfilled_dates: [],
  cancelled_at: null,
  business_id: 5,
  note: "",
  own_jars: false,
};

const dueToday = { ...scheduleBase, id: 1, quantity: 4, day: WEEKDAY_NAMES[todayIndex] };
const notDueYet = { ...scheduleBase, id: 2, quantity: 3, day: WEEKDAY_NAMES[(todayIndex + 4) % 7] };

type FulfilInput = Parameters<typeof import("../lib/schedules").fulfilPickup>[0];
const fulfilPickup = vi.fn(async (_input: FulfilInput) => 99);

/** How many of each farm's jars this customer has, by business id. Empty by
 *  default: someone who has never taken a jar home is told nothing of jars. */
let myJars = new Map<number, number>();
const setOwnJars = vi.fn(async (_id: number, _own: boolean) => dueToday);
/** The standing orders on file. Reassigned by the tests that need one in the
 *  customer's own jars. */
let mySchedules = [dueToday, notDueYet];

/** The farm this build of the store is for — set on a farm's own site
 *  (suchomskifarm.com/store), null on grazerbook.com. */
let pinnedFarm: number | null = null;
vi.mock("../lib/store-sites", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store-sites")>()),
  get storeBuildFarm() {
    return pinnedFarm;
  },
}));

vi.mock("../lib/jars", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/jars")>()),
  fetchMyJars: vi.fn(async () => myJars),
}));

vi.mock("../lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/schedules")>()),
  fetchMySchedules: vi.fn(async () => mySchedules),
  setOwnJars: (id: number, own: boolean) => setOwnJars(id, own),
  fulfilPickup: (input: FulfilInput) => fulfilPickup(input),
  fetchScheduleCapacity: (productId: number) => fetchScheduleCapacity(productId),
  createSchedule: (input: CreateInput) => createSchedule(input),
}));

type CompleteInput = Parameters<typeof import("../lib/orders").completePickup>[0];
const completePickup = vi.fn(async (_input: CompleteInput) => undefined);

const notifyOrderPlaced = vi.fn(async (_orderId: number) => undefined);

vi.mock("../lib/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/orders")>()),
  completePickup: (input: CompleteInput) => completePickup(input),
  notifyOrderPlaced: (orderId: number) => notifyOrderPlaced(orderId),
}));

vi.mock("../lib/payment-methods", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/payment-methods")>()),
  // The shop spans businesses, so the storefront reads every shop's methods
  // and picks the seller's at collection. Rocky Ridge's Zelle is here to be
  // left out: offering it on a Suchomski pickup is what the database's
  // composite key now refuses.
  fetchShopPaymentMethods: vi.fn(async () => [
    { code: "Cash", label: "Cash", active: true, sort_order: 10, business_id: 5 },
    {
      code: "Venmo", label: "Venmo", active: true, sort_order: 20, business_id: 5,
      pay_link: "https://venmo.com/u/Chris-Suchomski",
    },
    {
      code: "Check", label: "Check", active: true, sort_order: 30, business_id: 5,
      pay_link: "https://pay.example.com/suchomski",
    },
    { code: "Zelle", label: "Zelle", active: true, sort_order: 10, business_id: 13 },
  ]),
}));

/** The farm picked in the app's top bar, when there is a workspace at all. */
let topBarFarm: number | null = null;
vi.mock("../lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/workspace")>()),
  useOptionalWorkspace: () =>
    topBarFarm === null ? null : ({ business: { id: topBarFarm, name: "", type: "farm" } } as never),
}));

afterEach(() => {
  cleanup();
  otherFarms = [];
  topBarFarm = null;
  localStorage.clear();
  completePickup.mockClear();
  fulfilPickup.mockClear();
  createSchedule.mockClear();
  fetchScheduleCapacity.mockClear();
  myJars = new Map();
  mySchedules = [dueToday, notDueYet];
  pinnedFarm = null;
  myFarmIds = new Set();
  setOwnJars.mockClear();
  deletedAt = null;
  noProfile = false;
  myAccess = new Map([
    [5, "approved"],
    [13, "approved"],
    [31, "approved"],
  ]);
  requestStoreAccess.mockClear();
  updateMyDetails.mockClear();
  deleteMyAccount.mockClear();
  restoreMyAccount.mockClear();
});

const mount = async () => {
  const { default: CustomerStore } = await import("./CustomerStore");
  render(<CustomerStore />);
  await screen.findByText("Fresh today");
};

const reserve = vi.fn(async (_input: unknown) => 4801);

describe("Reserving off the shelf", () => {
  it("offers milk by the half gallon, up to what's left", async () => {
    await mount();
    const select = screen.getByLabelText("Quantity of Milk") as HTMLSelectElement;
    // 4 gallons left: eight half gallons, and nothing past what's there.
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Qty", "0.5 gallon", "1 gallon", "1.5 gallon", "2 gallon", "2.5 gallon", "3 gallon", "3.5 gallon", "4 gallon",
    ]);
  });

  it("reserves nothing until a quantity is picked, then exactly that", async () => {
    reserve.mockClear();
    await mount();
    const button = screen.getAllByRole("button", { name: "Reserve" })[0] as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Quantity of Milk"), { target: { value: "1.5" } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(reserve).toHaveBeenCalledWith({ productId: 1, quantity: 1.5 }));
    await waitFor(() =>
      expect(screen.getByText("Reserved 1.5 gallon of Milk. A confirmation is on its way to your email.")).toBeTruthy(),
    );
  });

  it("asks for the order emails once the reservation is placed, and only then", async () => {
    notifyOrderPlaced.mockClear();
    reserve.mockClear();
    await mount();
    fireEvent.change(screen.getByLabelText("Quantity of Milk"), { target: { value: "1" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Reserve" })[0]);
    await waitFor(() => expect(notifyOrderPlaced).toHaveBeenCalledWith(4801));
    expect(notifyOrderPlaced).toHaveBeenCalledTimes(1);

    // A reservation the database refuses sends nothing.
    notifyOrderPlaced.mockClear();
    reserve.mockRejectedValueOnce(new Error("Not enough available"));
    fireEvent.change(screen.getByLabelText("Quantity of Milk"), { target: { value: "1" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Reserve" })[0]);
    await waitFor(() => expect(screen.getByText("Not enough available")).toBeTruthy());
    expect(notifyOrderPlaced).not.toHaveBeenCalled();
  });

  it("says it's reserved under the button, and won't reserve again until a new quantity is picked", async () => {
    reserve.mockClear();
    await mount();
    fireEvent.change(screen.getByLabelText("Quantity of Milk"), { target: { value: "1" } });
    const button = screen.getAllByRole("button", { name: "Reserve" })[0] as HTMLButtonElement;
    fireEvent.click(button);
    // Joe's second order was a tap 1.8 seconds after the first had gone
    // through, when an empty box still meant 1 and the only sign it had
    // worked was at the top of the page.
    expect(await screen.findByText(/Reserved 1 gallon\. It's on your Pickup tab/)).toBeTruthy();
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(reserve).toHaveBeenCalledTimes(1);

    // Picking again clears it, and a new reservation is its own.
    fireEvent.change(screen.getByLabelText("Quantity of Milk"), { target: { value: "0.5" } });
    expect(screen.queryByText(/It's on your Pickup tab/)).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(reserve).toHaveBeenCalledTimes(2));
  });

  it("places one order for a double tap", async () => {
    reserve.mockClear();
    await mount();
    fireEvent.change(screen.getByLabelText("Quantity of Milk"), { target: { value: "1" } });
    const button = screen.getAllByRole("button", { name: "Reserve" })[0];
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(reserve).toHaveBeenCalledTimes(1));
    await screen.findByText(/It's on your Pickup tab/);
    expect(reserve).toHaveBeenCalledTimes(1);
  });

  it("says so when less than a half gallon is left, rather than offering none", async () => {
    products[0].available = 0.3;
    try {
      await mount();
      expect(screen.queryByLabelText("Quantity of Milk")).toBeNull();
      expect(screen.getByText(/Less than 0\.5 gallon left/)).toBeTruthy();
    } finally {
      products[0].available = 4;
    }
  });
});

describe("Shop tabs", () => {
  it("opens on Store, showing what's for sale", async () => {
    await mount();
    expect(screen.getByRole("button", { name: /Store/ })).toBeTruthy();
    expect(screen.getAllByText("Milk").length).toBeGreaterThan(0);
    // Pickup and Account content is not on screen yet.
    expect(screen.queryByText("History")).toBeNull();
  });

  it("puts reserved and scheduled items on Pickup, not on Store", async () => {
    await mount();
    // The open order and the weekly pickup both belong to Pickup.
    expect(screen.queryByText("Every week")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    expect(screen.getByText("Every week")).toBeTruthy();
    expect(screen.getByText("Your pickups")).toBeTruthy();
    // And the store's product list is gone.
    expect(screen.queryByText("Fresh today")).toBeNull();
  });

  it("counts what's waiting on the Pickup tab", async () => {
    await mount();
    // One open order plus two standing orders.
    const pickup = screen.getByRole("button", { name: /Pickup/ });
    expect(pickup.textContent).toContain("3");
  });

  it("shows account details and history on Account", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));

    expect(screen.getByText("Meghan Suchomski")).toBeTruthy();
    expect(screen.getByText("meghan@example.com")).toBeTruthy();
    expect(screen.getByText("555-0100")).toBeTruthy();
    // Four collected orders: $15 + $7 + $20, and one that was never priced.
    expect(screen.getByText(/4 orders · \$42\.00/)).toBeTruthy();
    expect(screen.getByText("History")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("ends the Account tab at Sign out, with no notice about animals under treatment", async () => {
    await mount();
    for (const tab of [/Store/, /Pickup/, /Account/]) {
      fireEvent.click(screen.getByRole("button", { name: tab }));
      expect(screen.queryByText(/under treatment/)).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("puts what each past order cost on the history row", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));

    const rows = [...document.querySelectorAll(".shop-pickup")].map((r) => r.textContent ?? "");

    // Paid in full: the cost, and what it was paid by. The date isn't on the
    // row any more — it's the heading over the group.
    expect(rows.some((t) => t.includes("Cash") && t.includes("$15.00"))).toBe(true);

    // Part paid: the cost, plus what's still outstanding.
    const short = rows.find((t) => t.includes("$20.00"));
    expect(short).toBeTruthy();
    expect(short).toContain("Check");
    expect(short).toContain("$8.00 still owed");

    // Never priced: a dash, not $0.00 — those are different claims.
    const unpriced = rows.find((t) => t.startsWith("4 gallon milk"));
    expect(unpriced).toContain("—");
    expect(unpriced).not.toContain("$");

    // Cancelled: nothing was collected, so there's no cost to show.
    const cancelled = rows.find((t) => t.includes("Cancelled"));
    expect(cancelled).toBeTruthy();
    expect(cancelled).not.toContain("$");
  });

  it("groups history under one heading per day, newest first", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));

    const days = [...document.querySelectorAll(".shop-history__day")];
    // 24 June (two orders), 3 June, 21 May, 2 May.
    expect(days.length).toBe(4);

    // Matched on the parts rather than the whole string: the label is
    // formatted in the viewer's locale, so "June 24" and "24 June" are both
    // correct and neither is worth pinning.
    const labels = days.map((d) => d.querySelector(".shop-history__heading .eyebrow")?.textContent ?? "");
    expect(labels[0]).toMatch(/June.*24|24.*June/);
    expect(labels[1]).toMatch(/June.*3|3.*June/);
    expect(labels[2]).toMatch(/May.*21|21.*May/);
    expect(labels[3]).toMatch(/May.*2|2.*May/);

    const totals = days.map((d) => d.querySelector(".shop-history__day-total")?.textContent ?? null);

    // The day with two pickups carries both, and totals them: $15 + $7.
    expect(days[0].querySelectorAll(".shop-pickup").length).toBe(2);
    expect(totals[0]).toBe("$22.00");

    // A day whose only order was cancelled has nothing to total.
    expect(days[2].textContent).toContain("Cancelled");
    expect(totals[2]).toBeNull();
  });

  it("goes back to Store when the tab is pressed again", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));
    expect(screen.queryByText("Fresh today")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Store/ }));
    expect(screen.getByText("Fresh today")).toBeTruthy();
  });

  it("marks the current tab for assistive tech", async () => {
    await mount();
    expect(screen.getByRole("button", { name: /Store/ }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    expect(screen.getByRole("button", { name: /Pickup/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: /Store/ }).getAttribute("aria-current")).toBeNull();
  });
});

/**
 * Completing a pickup from the customer's side. These press the controls
 * rather than only looking for them: the tabs themselves shipped once as
 * labels that rendered perfectly and did nothing, and only a test that
 * clicks can tell the difference.
 */
describe("Collecting an order", () => {
  const openPickupTab = async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
  };

  it("offers what the farm selling it takes, and nothing another farm takes", async () => {
    // Check is here because migration 022 put it in the table. Zelle is not,
    // because it belongs to Rocky Ridge and this is a Suchomski pickup — the
    // shop spans businesses but a payment does not, and the composite key on
    // orders.payment_method would refuse it at the moment of collection.
    await openPickupTab();
    fireEvent.click(screen.getAllByRole("button", { name: "I've picked this up" })[0]);

    const select = screen.getByLabelText("How you paid") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "Cash", "Venmo", "Check"]);
  });

  it("shows where to pay, with the amount, once they pick a method that has a link", async () => {
    await openPickupTab();
    const buttons = screen.getAllByRole("button", { name: "I've picked this up" });
    fireEvent.click(buttons[buttons.length - 1]);

    // Nothing until they say how they paid.
    expect(screen.queryByRole("link", { name: /Venmo/ })).toBeNull();

    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Venmo" } });
    // In Venmo's blue, with Venmo's wordmark read out as "Venmo".
    const link = screen.getByRole("link", { name: "Pay $20.00 with Venmo" }) as HTMLAnchorElement;
    // Pre-filled: the farm, the amount and a note, not just the profile.
    const url = new URL(link.href);
    expect(url.origin + url.pathname).toBe("https://venmo.com/Chris-Suchomski");
    expect(url.searchParams.get("txn")).toBe("pay");
    expect(url.searchParams.get("amount")).toBe("20.00");
    expect(url.searchParams.get("note")).toMatch(/^Milk pickup, 2 gallon, [A-Z][a-z]{2} \d{1,2}/);
    expect(link.className).toContain("shop-paylink__btn--venmo");
    expect(link.querySelector("svg[aria-label='Venmo']")).not.toBeNull();
    // Opens Venmo beside the shop, not in place of it, and hands it nothing.
    expect(link.target).toBe("_blank");
    expect(link.rel).toContain("noopener");
    expect(screen.getByText("venmo.com/u/Chris-Suchomski")).toBeTruthy();

    // For a computer: a code to scan with a phone, carrying the same
    // payment, and Venmo's website for anyone without a phone to hand.
    expect(screen.getByRole("img", { name: "QR code to pay $20.00 with Venmo" })).toBeTruthy();
    expect(screen.getByText("Scan to pay $20.00 with Venmo")).toBeTruthy();
    const web = new URL((screen.getByRole("link", { name: /Pay on venmo\.com/ }) as HTMLAnchorElement).href);
    expect(web.origin + web.pathname).toBe("https://account.venmo.com/pay");
    expect(web.searchParams.get("recipients")).toBe("Chris-Suchomski");
    expect(web.searchParams.get("amount")).toBe("20.00");

    // A short pickup re-prices the payment too.
    fireEvent.change(screen.getByLabelText("Quantity of Milk picked up"), { target: { value: "1.5" } });
    const shorter = screen.getByRole("link", { name: "Pay $15.00 with Venmo" }) as HTMLAnchorElement;
    expect(new URL(shorter.href).searchParams.get("amount")).toBe("15.00");
    fireEvent.change(screen.getByLabelText("Quantity of Milk picked up"), { target: { value: "2" } });

    // A link that isn't Venmo's gets a plain button, not Venmo's colours.
    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Check" } });
    const plain = screen.getByRole("link", { name: /Pay \$20\.00 on Check/ }) as HTMLAnchorElement;
    expect(plain.className).not.toContain("venmo");

    // A method with no link shows none.
    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Cash" } });
    expect(screen.queryByRole("link", { name: /Pay \$/ })).toBeNull();
  });

  it("sends the quantity, the method and the money the price implies", async () => {
    await openPickupTab();
    // The order card comes after the standing orders; it's for 2 gallons.
    const buttons = screen.getAllByRole("button", { name: "I've picked this up" });
    fireEvent.click(buttons[buttons.length - 1]);

    // Pre-filled with the whole order, and priced at $10 a gallon.
    expect((screen.getByLabelText("Quantity of Milk picked up") as HTMLInputElement).value).toBe("2");
    expect(screen.getByText("That's $20.00.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Check" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm pickup" }));

    await waitFor(() => expect(completePickup).toHaveBeenCalledTimes(1));
    expect(completePickup).toHaveBeenCalledWith({
      orderId: 12,
      finalQuantity: 2,
      paymentMethod: "Check",
      amountPaid: 20,
    });
  });

  it("thanks them by name once the pickup is confirmed, with what they took", async () => {
    await openPickupTab();
    const buttons = screen.getAllByRole("button", { name: "I've picked this up" });
    fireEvent.click(buttons[buttons.length - 1]);
    // Nothing to thank anyone for until it's confirmed.
    expect(screen.queryByText(/Thank you/)).toBeNull();
    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Check" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm pickup" }));

    const card = await screen.findByRole("status");
    expect(card.textContent).toContain("Thank you, Meghan!");
    expect(card.textContent).toContain("We're grateful you buy from our farm.");
    expect(card.textContent).toContain("2 gallon of milk — $20.00 by check.");
    expect(screen.queryByText(/^Collected /)).toBeNull();
  });

  it("doesn't thank them when the pickup didn't go through", async () => {
    completePickup.mockRejectedValueOnce(new Error("That order was already collected."));
    await openPickupTab();
    const buttons = screen.getAllByRole("button", { name: "I've picked this up" });
    fireEvent.click(buttons[buttons.length - 1]);
    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Cash" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm pickup" }));

    expect(await screen.findByText("That order was already collected.")).toBeTruthy();
    expect(screen.queryByText(/Thank you/)).toBeNull();
  });

  it("reprices a short pickup and says where the rest goes", async () => {
    await openPickupTab();
    const buttons = screen.getAllByRole("button", { name: "I've picked this up" });
    fireEvent.click(buttons[buttons.length - 1]);

    fireEvent.change(screen.getByLabelText("Quantity of Milk picked up"), { target: { value: "1.5" } });
    expect(screen.getByText(/That's \$15\.00\. 0\.5 gallon goes back on the shelf\./)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Cash" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm pickup" }));

    await waitFor(() => expect(completePickup).toHaveBeenCalledTimes(1));
    expect(completePickup.mock.calls[0][0]).toMatchObject({ finalQuantity: 1.5, amountPaid: 15 });
  });

  it("won't submit without a payment method, or for more than was ordered", async () => {
    await openPickupTab();
    const buttons = screen.getAllByRole("button", { name: "I've picked this up" });
    fireEvent.click(buttons[buttons.length - 1]);

    // The method starts unchosen, so the button is held until it's answered.
    expect(screen.getByText("How did you pay?")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Confirm pickup" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Cash" } });
    fireEvent.change(screen.getByLabelText("Quantity of Milk picked up"), { target: { value: "9" } });
    expect(screen.getByText(/This is for 2\./)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Confirm pickup" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Confirm pickup" }));
    expect(completePickup).not.toHaveBeenCalled();
  });

  it("collects a standing order only once its stock is being held", async () => {
    await openPickupTab();
    // Two standing orders, one open order — but only the one due today and
    // the open order can be collected.
    expect(screen.getAllByRole("button", { name: "I've picked this up" }).length).toBe(2);

    fireEvent.click(screen.getAllByRole("button", { name: "I've picked this up" })[0]);
    fireEvent.change(screen.getByLabelText("How you paid"), { target: { value: "Venmo" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm pickup" }));

    await waitFor(() => expect(fulfilPickup).toHaveBeenCalledTimes(1));
    expect(fulfilPickup).toHaveBeenCalledWith({
      scheduleId: 1,
      quantity: 4,
      paymentMethod: "Venmo",
      amountPaid: 40,
    });
    expect(completePickup).not.toHaveBeenCalled();
  });
});

/**
 * Starting a weekly pickup. The quantity used to be a free-text box, which
 * would take any number the customer typed and let the insert decide — and
 * for a first pickup more than three days out, check_schedule_capacity waves
 * everything through, so nothing decided at all.
 */
describe("Starting a weekly pickup", () => {
  const openPanel = async (product = "Milk") => {
    await mount();
    const cards = [...document.querySelectorAll(".shop-product")];
    const card = cards.find((c) => c.textContent?.includes(product))!;
    fireEvent.click(card.querySelector(".shop-subscribe-link")!);
    await waitFor(() => expect(fetchScheduleCapacity).toHaveBeenCalled());
    return card;
  };

  const options = (label: string) =>
    [...(screen.getByLabelText(label) as HTMLSelectElement).options].map((o) => o.textContent);

  it("offers milk by the half gallon, capped at the day's forecast", async () => {
    await openPanel();
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Sunday" } });

    // Sunday forecasts 3.2 gallons, so the list stops at 3 — 3.5 would be
    // more than the farm expects to have.
    expect(options("Weekly quantity of Milk")).toEqual([
      "How much?",
      "0.5 gallon",
      "1 gallon",
      "1.5 gallon",
      "2 gallon",
      "2.5 gallon",
      "3 gallon",
    ]);
  });

  it("offers eggs by the dozen, not the half dozen", async () => {
    await openPanel("Eggs");
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Thursday" } });

    // 3.1 dozen forecast — three whole dozen.
    expect(options("Weekly quantity of Eggs")).toEqual(["How much?", "1 dozen", "2 dozen", "3 dozen"]);
  });

  it("re-caps the list when the day changes", async () => {
    await openPanel();
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Monday" } });
    expect(options("Weekly quantity of Milk").length).toBe(13); // 0.5 … 6

    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Thursday" } });
    expect(options("Weekly quantity of Milk")).toEqual(["How much?", "0.5 gallon", "1 gallon", "1.5 gallon"]);
  });

  it("drops a chosen quantity the new day can't cover", async () => {
    await openPanel();
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Monday" } });
    fireEvent.change(screen.getByLabelText("Weekly quantity of Milk"), { target: { value: "5" } });
    expect((screen.getByLabelText("Weekly quantity of Milk") as HTMLSelectElement).value).toBe("5");

    // Thursday only forecasts 1.5 — 5 gallons can't quietly survive the move.
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Thursday" } });
    expect((screen.getByLabelText("Weekly quantity of Milk") as HTMLSelectElement).value).toBe("");
  });

  it("offers nothing on a day that can't cover a single step", async () => {
    await openPanel();
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Friday" } });

    // 0.3 of a gallon is not half a gallon, and "0" is not an offer.
    expect(options("Weekly quantity of Milk")).toEqual(["No milk that day"]);
    expect((screen.getByLabelText("Weekly quantity of Milk") as HTMLSelectElement).disabled).toBe(true);
  });

  it("says what each day is expected to have, so another day is a real suggestion", async () => {
    await openPanel();
    expect(options("Pickup day")).toContain("Mondays — 6 gallon expected");
    expect(options("Pickup day")).toContain("Fridays — none expected");
  });

  it("carries the note about inventory", async () => {
    const card = await openPanel();
    expect(card.textContent).toContain(
      "Inventory fluctuates, if we don't have the quantity you're hoping for, try another day or ask us for help!",
    );
  });

  it("won't start until a quantity is chosen, then sends the one that was", async () => {
    await openPanel();
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Monday" } });

    const start = screen.getByRole("button", { name: "Start weekly pickup" }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Weekly quantity of Milk"), { target: { value: "2.5" } });
    expect(start.disabled).toBe(false);
    fireEvent.click(start);

    await waitFor(() => expect(createSchedule).toHaveBeenCalledTimes(1));
    expect(createSchedule.mock.calls[0][0]).toMatchObject({ productId: 1, quantity: 2.5, day: "Monday" });
  });

  it("starts one weekly pickup for a double tap, not two", async () => {
    createSchedule.mockClear();
    let finish!: () => void;
    createSchedule.mockImplementationOnce(() => new Promise<never>((resolve) => (finish = () => resolve({} as never))));
    await openPanel();
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Monday" } });
    fireEvent.change(screen.getByLabelText("Weekly quantity of Milk"), { target: { value: "2.5" } });
    const start = screen.getByRole("button", { name: "Start weekly pickup" });
    // Both taps land before the page redraws.
    fireEvent.click(start);
    fireEvent.click(start);
    await waitFor(() => expect(createSchedule).toHaveBeenCalledTimes(1));
    finish();
    await waitFor(() => expect(screen.getByText(/Every Monday: 2.5 gallon of milk/)).toBeTruthy());
    expect(createSchedule).toHaveBeenCalledTimes(1);
  });
});

describe("One farm at a time", () => {
  const beef = { id: 41, name: "Ground beef", unit: "pound", price: 8, business_id: 31, available: 12, type_code: "meat", jars_per_unit: null };
  const honey = { id: 51, name: "Honey", unit: "jar", price: 12, business_id: 13, available: 6, type_code: "honey", jars_per_unit: null };

  it("names the farm, and offers no choice, when there is only one", async () => {
    await mount();
    expect(document.querySelector(".customer-shell__farm")?.textContent).toBe("Suchomski Family Farm.");
    expect(screen.queryByLabelText("Farm")).toBeNull();
  });

  it("puts the farm being shopped in the header, not one name for every farm", async () => {
    otherFarms = [beef];
    await mount();
    expect(document.querySelector(".customer-shell__farm")?.textContent).toBe("Grassway Organics.");
    fireEvent.change(screen.getByLabelText("Farm"), { target: { value: "5" } });
    expect(document.querySelector(".customer-shell__farm")?.textContent).toBe("Suchomski Family Farm.");
  });

  it("shows one farm's shelves, not every farm's products in one list", async () => {
    // The owner of three farms opened the shop and got all of them mixed.
    otherFarms = [beef];
    await mount();
    const picker = screen.getByLabelText("Farm") as HTMLSelectElement;
    expect([...picker.options].map((o) => o.textContent)).toEqual(["Grassway Organics", "Suchomski Family Farm"]);
    // First by name, with nothing else to go on.
    expect(picker.value).toBe("31");
    expect(screen.getByText("Ground beef")).toBeTruthy();
    expect(screen.queryByText("Milk")).toBeNull();

    fireEvent.change(picker, { target: { value: "5" } });
    expect(screen.getAllByText("Milk").length).toBeGreaterThan(0);
    expect(screen.queryByText("Ground beef")).toBeNull();
  });

  it("opens on the farm picked in the app's top bar", async () => {
    otherFarms = [beef];
    topBarFarm = 5;
    await mount();
    expect((screen.getByLabelText("Farm") as HTMLSelectElement).value).toBe("5");
    expect(screen.queryByText("Ground beef")).toBeNull();
  });

  it("remembers the farm picked here over the top bar's", async () => {
    otherFarms = [beef];
    topBarFarm = 5;
    await mount();
    fireEvent.change(screen.getByLabelText("Farm"), { target: { value: "31" } });
    cleanup();
    await mount();
    expect((screen.getByLabelText("Farm") as HTMLSelectElement).value).toBe("31");
    expect(screen.getByText("Ground beef")).toBeTruthy();
  });

  it("counts and lists only this farm's pickups", async () => {
    // The open order and both standing orders are Suchomski milk.
    otherFarms = [beef];
    await mount();
    expect(screen.getByRole("button", { name: /Pickup/ }).textContent).not.toMatch(/\d/);
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    expect(document.querySelectorAll(".shop-pickup").length).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: /Store/ }));
    fireEvent.change(screen.getByLabelText("Farm"), { target: { value: "5" } });
    expect(screen.getByRole("button", { name: /Pickup/ }).textContent).toContain("3");
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    expect(document.querySelectorAll(".shop-pickup").length).toBeGreaterThan(0);
  });

  it("says how this farm takes payment, not every farm's ways together", async () => {
    otherFarms = [honey];
    await mount();
    fireEvent.change(screen.getByLabelText("Farm"), { target: { value: "13" } });
    expect(screen.getByText(/Pay by Zelle when you collect/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Farm"), { target: { value: "5" } });
    expect(screen.getByText(/Pay by Cash, Venmo or Check when you collect/)).toBeTruthy();
  });

  it("keeps the order history whole, across farms", async () => {
    otherFarms = [beef];
    await mount();
    // Grassway is showing, and every order on file is Suchomski's — the
    // account still counts all of them, because it is the person's, not the farm's.
    expect((screen.getByLabelText("Farm") as HTMLSelectElement).value).toBe("31");
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));
    expect(screen.getByText(/4 orders · \$42\.00/)).toBeTruthy();
    expect(document.querySelectorAll(".shop-pickup").length).toBeGreaterThan(0);
  });
});

describe("The farm's jars", () => {
  const openPickup = async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
  };
  const jarsCard = () => screen.getByRole("group", { name: "Our jars" });

  it("says nothing about jars to someone who has never taken one home", async () => {
    await openPickup();
    expect(screen.queryByRole("group", { name: "Our jars" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));
    expect(screen.queryByText("Our jars")).toBeNull();
  });

  it("shows how many they have", async () => {
    myJars = new Map([[5, 4]]);
    await openPickup();
    expect(within(jarsCard()).getByText("You have 4 jars of ours")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));
    expect(screen.getByText("4 jars with you")).toBeTruthy();
  });

  it("keeps the rule behind the count out of sight until it's asked for", async () => {
    myJars = new Map([[5, 4]]);
    await openPickup();
    expect(screen.queryByText(/1 jar for every half gallon of milk/)).toBeNull();
    fireEvent.click(within(jarsCard()).getByRole("button", { name: "About our jars" }));
    expect(screen.getByText(/1 jar for every half gallon of milk/)).toBeTruthy();
    expect(screen.getByText(/we take them off your count once they're back at the farm/)).toBeTruthy();
  });

  it("counts this farm's jars, not another farm's", async () => {
    myJars = new Map([[31, 6]]);
    await openPickup();
    expect(screen.queryByRole("group", { name: "Our jars" })).toBeNull();
  });

  it("gives the customer nothing to change the count with — that's the farm's", async () => {
    myJars = new Map([[5, 4]]);
    await openPickup();
    // The only control on the card is the (i).
    expect(within(jarsCard()).queryAllByRole("spinbutton")).toHaveLength(0);
    expect(within(jarsCard()).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(jarsCard()).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "About our jars",
    ]);
    expect(screen.queryByRole("button", { name: /return/i })).toBeNull();
  });

  it("says so plainly once every jar is back", async () => {
    myJars = new Map([[5, 0]]);
    await openPickup();
    expect(within(jarsCard()).getByText("You have none of our jars")).toBeTruthy();
  });

  it("says how many jars a pickup goes home in, before it's confirmed", async () => {
    await openPickup();
    // The weekly 4 gallons, due today: eight half-gallon jars.
    fireEvent.click(screen.getAllByRole("button", { name: "I've picked this up" })[0]);
    expect(screen.getByText("Goes home in 8 jars of ours. Please bring them back.")).toBeTruthy();
    // Taking less takes fewer — three quarters of a gallon still needs two.
    fireEvent.change(screen.getByLabelText("Quantity of Milk picked up"), { target: { value: "0.75" } });
    expect(screen.getByText("Goes home in 2 jars of ours. Please bring them back.")).toBeTruthy();
  });
});

describe("Bringing your own jars", () => {
  const openPanel = async (product: string) => {
    await mount();
    const card = [...document.querySelectorAll(".shop-product")].find((c) => c.textContent?.includes(product))!;
    fireEvent.click(card.querySelector(".shop-subscribe-link")!);
    await waitFor(() => expect(fetchScheduleCapacity).toHaveBeenCalled());
  };
  const start = async () => {
    fireEvent.change(screen.getByLabelText("Pickup day"), { target: { value: "Monday" } });
    fireEvent.change(screen.getByLabelText(/^Weekly quantity of/), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Start weekly pickup" }));
    await waitFor(() => expect(createSchedule).toHaveBeenCalledTimes(1));
    return createSchedule.mock.calls[0][0];
  };

  it("is offered when starting a weekly pickup of milk, and sent when ticked", async () => {
    await openPanel("Milk");
    const box = screen.getByLabelText("I'll bring my own jars") as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(await start()).toMatchObject({ productId: 1, ownJars: true });
  });

  it("is the farm's jars unless they say otherwise", async () => {
    await openPanel("Milk");
    expect(await start()).toMatchObject({ productId: 1, ownJars: false });
  });

  it("isn't asked about something that doesn't go home in jars", async () => {
    await openPanel("Eggs");
    expect(screen.queryByLabelText("I'll bring my own jars")).toBeNull();
    expect(await start()).toMatchObject({ productId: 3, ownJars: false });
  });

  it("can be changed on a weekly pickup that's already running", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    const boxes = screen.getAllByLabelText(/^I bring my own jars for the /) as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    expect(boxes[0].checked).toBe(false);
    fireEvent.click(boxes[0]);
    await waitFor(() => expect(setOwnJars).toHaveBeenCalledTimes(1));
    expect(setOwnJars).toHaveBeenCalledWith(1, true);
    expect(await screen.findByText(/from your next pickup this goes home in your own jars/)).toBeTruthy();
  });

  it("shows which pickups are in their own jars, and says nothing about jars when collecting one", async () => {
    mySchedules = [{ ...dueToday, own_jars: true }, notDueYet];
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    const boxes = screen.getAllByLabelText(/^I bring my own jars for the /) as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
    fireEvent.click(screen.getAllByRole("button", { name: "I've picked this up" })[0]);
    expect(screen.getByRole("button", { name: "Confirm pickup" })).toBeTruthy();
    expect(screen.queryByText(/own jars —/)).toBeNull();
    expect(screen.queryByText(/Goes home in/)).toBeNull();
  });

  it("still asks for the farm's jars back on a pickup in its jars", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "I've picked this up" })[0]);
    expect(screen.getByText(/^Goes home in .+ of ours\. Please bring them back\.$/)).toBeTruthy();
  });
});

describe("On the farm's own site", () => {
  const beef = { id: 41, name: "Ground beef", unit: "pound", price: 8, business_id: 31, available: 12, type_code: "meat", jars_per_unit: null };
  const honey = { id: 51, name: "Honey", unit: "jar", price: 12, business_id: 13, available: 6, type_code: "honey", jars_per_unit: null };
  const beefOrder = {
    id: 90, product_id: 41, quantity: 3, status: "completed", reserved_date: "2026-06-05T00:00:00Z",
    picked_up_date: "2026-06-06T17:00:00Z", cancelled_date: null, unit_price: 8, total_cost: 24, amount_paid: 24,
    payment_method: "Cash",
  };
  const beefWeekly = { ...scheduleBase, id: 9, product_id: 41, quantity: 2, day: "Monday", business_id: 31 };

  afterEach(() => {
    const i = orders.indexOf(beefOrder as (typeof orders)[number]);
    if (i >= 0) orders.splice(i, 1);
  });

  it("shows that farm's shelves only, with no choice of farm, whatever else has a store", async () => {
    pinnedFarm = 5;
    otherFarms = [beef, honey];
    topBarFarm = 31;
    await mount();
    expect(screen.queryByLabelText("Farm")).toBeNull();
    expect(document.querySelector(".customer-shell__farm")?.textContent).toBe("Suchomski Family Farm.");
    expect(screen.getAllByText("Milk").length).toBeGreaterThan(0);
    expect(screen.queryByText("Ground beef")).toBeNull();
    expect(screen.queryByText("Honey")).toBeNull();
  });

  it("leaves another farm's orders and weekly pickups out of the customer's own pages", async () => {
    pinnedFarm = 5;
    otherFarms = [beef];
    orders.push(beefOrder as (typeof orders)[number]);
    mySchedules = [dueToday, notDueYet, beefWeekly];
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    expect(screen.queryByText(/ground beef/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));
    expect(screen.queryByText(/ground beef/i)).toBeNull();
    // Four collected at this farm; the beef isn't counted.
    expect(screen.getByText(/4 orders · \$42\.00/)).toBeTruthy();
  });

  it("is every farm a customer can buy from on grazerbook.com", async () => {
    otherFarms = [beef];
    orders.push(beefOrder as (typeof orders)[number]);
    await mount();
    expect(screen.getByLabelText("Farm")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));
    expect(screen.getByText(/5 orders · \$66\.00/)).toBeTruthy();
  });
});

describe("The way back to Grazerbook", () => {
  const beef = { id: 41, name: "Ground beef", unit: "pound", price: 8, business_id: 31, available: 12, type_code: "meat", jars_per_unit: null };
  const back = () => screen.queryByRole("link", { name: "Grazerbook →" });
  const header = () => document.querySelector<HTMLElement>(".customer-shell__header")!;

  it("isn't there for a customer", async () => {
    await mount();
    expect(back()).toBeNull();
    expect(header().textContent).toContain("Farm store");
  });

  it("is in the header for the farm's own people, in place of 'Farm store'", async () => {
    myFarmIds = new Set([5]);
    await mount();
    expect(back()).toBeTruthy();
    expect(header().contains(back())).toBe(true);
    expect(header().textContent).not.toContain("Farm store");
  });

  it("goes to grazerbook.com from the farm's own site", async () => {
    myFarmIds = new Set([5]);
    pinnedFarm = 5;
    await mount();
    expect(back()!.getAttribute("href")).toBe("https://grazerbook.com/");
  });

  it("goes to Grazerbook's home page from the store inside Grazerbook", async () => {
    myFarmIds = new Set([5]);
    await mount();
    expect(back()!.getAttribute("href")).toBe("#/");
  });

  it("follows the farm being shopped: someone else's farm, they're a customer there", async () => {
    otherFarms = [beef];
    myFarmIds = new Set([31]);
    topBarFarm = 5;
    await mount();
    expect(back()).toBeNull();
    fireEvent.change(screen.getByLabelText("Farm"), { target: { value: "31" } });
    expect(back()).toBeTruthy();
  });
});

describe("Their account", () => {
  const openAccount = async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Account/ }));
  };

  it("edits their name and phone, starting from what's on file", async () => {
    await openAccount();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Your details" });
    expect((within(form).getByLabelText("First name") as HTMLInputElement).value).toBe("Meghan");
    expect((within(form).getByLabelText("Last name") as HTMLInputElement).value).toBe("Suchomski");
    expect((within(form).getByLabelText("Phone") as HTMLInputElement).value).toBe("555-0100");
    // The sign-in address is shown, not offered.
    expect(within(form).queryByLabelText(/email/i)).toBeNull();
    expect(within(form).getByText(/Signed in as meghan@example\.com/)).toBeTruthy();

    fireEvent.change(within(form).getByLabelText("Last name"), { target: { value: "Smith" } });
    fireEvent.change(within(form).getByLabelText("Phone"), { target: { value: "555-0142" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(updateMyDetails).toHaveBeenCalledTimes(1));
    expect(updateMyDetails).toHaveBeenCalledWith("u1", "meghan@example.com", {
      firstName: "Meghan",
      lastName: "Smith",
      phone: "555-0142",
    });
    expect(await screen.findByText("Your details are saved.")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Your details" })).toBeNull();
  });

  it("won't save without a name, and cancelling changes nothing", async () => {
    await openAccount();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: " " } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "" } });
    expect(screen.getByText("Tell us your name.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(updateMyDetails).not.toHaveBeenCalled();
    expect(screen.getByText("Meghan Suchomski")).toBeTruthy();
  });

  it("says what deleting does before doing it, and can be backed out of", async () => {
    await openAccount();
    fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
    const panel = screen.getByRole("group", { name: "Delete my account" });
    expect(within(panel).getByText(/reservations and weekly pickups you have will be cancelled/)).toBeTruthy();
    expect(within(panel).getByText(/keeps its record of what you've bought/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("group", { name: "Delete my account" })).toBeNull();
    expect(deleteMyAccount).not.toHaveBeenCalled();
  });

  it("reminds them of the farm's jars they still have", async () => {
    myJars = new Map([[5, 3]]);
    await openAccount();
    fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
    expect(screen.getByText("You still have 3 of our jars. Please bring them back.")).toBeTruthy();
  });

  it("deletes, then shows the account as deleted with the way back", async () => {
    await openAccount();
    fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
    const panel = screen.getByRole("group", { name: "Delete my account" });
    fireEvent.click(within(panel).getByRole("button", { name: "Delete my account" }));
    await waitFor(() => expect(deleteMyAccount).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Your account is deleted")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restore my account" })).toBeTruthy();
    // No shop behind it.
    expect(screen.queryByRole("button", { name: /Store/ })).toBeNull();
  });

  it("isn't offered to the farm's own people", async () => {
    myFarmIds = new Set([5]);
    await openAccount();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete my account" })).toBeNull();
  });

  it("isn't offered to a login with no profile, which can still save a name", async () => {
    noProfile = true;
    await openAccount();
    expect(screen.queryByRole("button", { name: "Delete my account" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Cass" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateMyDetails).toHaveBeenCalledTimes(1));
    expect(updateMyDetails.mock.calls[0][2]).toMatchObject({ firstName: "Cass" });
  });

  it("signs a deleted account in to the restore page, and restoring opens the shop again", async () => {
    deletedAt = "2026-12-05T15:00:00Z";
    const { default: CustomerStore } = await import("./CustomerStore");
    render(<CustomerStore />);
    expect(await screen.findByText("Your account is deleted")).toBeTruthy();
    expect(screen.getByText(/You deleted it on December 5, 2026\./)).toBeTruthy();
    expect(screen.queryByText("Fresh today")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restore my account" }));
    await waitFor(() => expect(restoreMyAccount).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Fresh today")).toBeTruthy();
  });
});

describe("A new account, before the farm approves it", () => {
  const mountGate = async () => {
    const { default: CustomerStore } = await import("./CustomerStore");
    render(<CustomerStore />);
  };

  it("asks the farm the first time, and shows a thank-you in place of the store", async () => {
    myAccess = new Map();
    await mountGate();
    expect(await screen.findByText("Thanks for signing up!")).toBeTruthy();
    await waitFor(() => expect(requestStoreAccess).toHaveBeenCalledWith(5));
    expect(requestStoreAccess).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Suchomski Family Farm approves every new account before it can order/)).toBeTruthy();
    expect(await screen.findByText("Check back soon.")).toBeTruthy();
    // No shelves, no tabs.
    expect(screen.queryByText("Fresh today")).toBeNull();
    expect(screen.queryByRole("button", { name: /Pickup/ })).toBeNull();
  });

  it("checks in once per visit while waiting, and opens the store once approved", async () => {
    myAccess = new Map([[5, "pending"]]);
    await mountGate();
    expect(await screen.findByText("Check back soon.")).toBeTruthy();
    // Once for the visit — the farm is told about them once, server side.
    await waitFor(() => expect(requestStoreAccess).toHaveBeenCalledTimes(1));
    myAccess = new Map([[5, "approved"]]);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText("Fresh today")).toBeTruthy();
  });

  it("tells a declined account plainly, with no way to keep checking", async () => {
    myAccess = new Map([[5, "declined"]]);
    await mountGate();
    expect(await screen.findByText("Not approved")).toBeTruthy();
    expect(requestStoreAccess).not.toHaveBeenCalled();
    expect(screen.getByText(/hasn't approved this account for its store/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(screen.queryByText("Fresh today")).toBeNull();
  });

  it("never stops the farm's own people", async () => {
    myAccess = new Map();
    myFarmIds = new Set([5]);
    await mount();
    expect(screen.getAllByText("Milk").length).toBeGreaterThan(0);
    expect(requestStoreAccess).not.toHaveBeenCalled();
  });

  it("has a login with no profile give its name before asking", async () => {
    myAccess = new Map();
    noProfile = true;
    await mountGate();
    expect(await screen.findByText("Tell us who you are")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Your details" })).toBeTruthy();
    expect(requestStoreAccess).not.toHaveBeenCalled();
  });

  it("still shows the store when where they stand can't be read — the database refuses unapproved orders", async () => {
    myAccess = null;
    await mount();
    expect(screen.getAllByText("Milk").length).toBeGreaterThan(0);
  });
});

describe("A product the farm hides while it's out", () => {
  const shown = () => [...document.querySelectorAll(".shop-product")].map((c) => c.querySelector(".shop-product__name")?.textContent);
  const eggs = products[1] as (typeof products)[number] & { hide_when_empty?: boolean };
  afterEach(() => {
    delete eggs.hide_when_empty;
    eggs.available = 0;
  });

  it("still shows, sold out, when the farm hasn't asked to hide it", async () => {
    await mount();
    expect(shown()).toEqual(["Milk", "Eggs"]);
  });

  it("is off the shelf while none is available", async () => {
    eggs.hide_when_empty = true;
    await mount();
    expect(shown()).toEqual(["Milk"]);
  });

  it("is back as soon as there's some", async () => {
    eggs.hide_when_empty = true;
    eggs.available = 2;
    await mount();
    expect(shown()).toEqual(["Milk", "Eggs"]);
  });
});
