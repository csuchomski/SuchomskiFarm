// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

/**
 * Standing orders, from the farm's side — whose jars a weekly pickup goes
 * home in. A customer who fills their own jars shouldn't be counted for the
 * farm's, and the farmer has to be able to say so when setting one up for
 * them and to change it afterwards.
 */

const business = { id: 5, name: "Suchomski Family Farm", type: "farm" };

vi.mock("../lib/workspace", () => ({
  useWorkspace: () => ({
    loading: false, error: null, businesses: [business], business,
    modules: ["herd", "store", "books"], farmId: "farm-1", role: "owner",
    userId: "u1", migrated: true, setBusinessId: vi.fn(),
  }),
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("../lib/auth", () => ({
  useAuth: () => ({ session: { user: { id: "u1" } }, loading: false }),
  signOut: vi.fn(),
}));

const customers = [
  { id: "cust-1", first_name: "Meghan", last_name: "Suchomski", email: "meghan@example.com", phone: null,
    role: "buyer", archived_at: null, created_at: "2026-05-01T00:00:00Z" },
  { id: "cust-2", first_name: "Tom", last_name: "Vollmer", email: "tom@example.com", phone: null,
    role: "buyer", archived_at: null, created_at: "2026-05-02T00:00:00Z" },
];

vi.mock("../lib/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/orders")>()),
  fetchCustomers: vi.fn(async () => customers),
}));

vi.mock("../lib/store-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store-data")>()),
  fetchStoreData: vi.fn(async () => ({
    products: [
      { id: 1, name: "Milk", unit: "gallon", price: 10, jars_per_unit: 2, onHand: 6, claimed: 0, openToShop: 6, batches: [] },
      { id: 3, name: "Eggs", unit: "dozen", price: 7, jars_per_unit: null, onHand: 6, claimed: 0, openToShop: 6, batches: [] },
    ],
    discards: [],
    production: [],
  })),
}));

const base = {
  start_date: null, skipped_dates: [] as string[], fulfilled_dates: [] as string[], cancelled_at: null as string | null,
  business_id: 5, note: "",
};
let schedules = [
  { ...base, id: 1, customer_id: "cust-1", product_id: 1, quantity: 2, day: "Wednesday", own_jars: false },
  { ...base, id: 2, customer_id: "cust-2", product_id: 1, quantity: 1, day: "Friday", own_jars: true },
  { ...base, id: 3, customer_id: "cust-2", product_id: 3, quantity: 2, day: "Friday", own_jars: false },
];

type CreateInput = Parameters<typeof import("../lib/schedules").createSchedule>[0];
const createSchedule = vi.fn(async (_input: CreateInput) => schedules[0]);
const setOwnJars = vi.fn(async (_id: number, _own: boolean) => schedules[0]);
const fulfilPickup = vi.fn(async (_i: Record<string, unknown>) => 99);
const skipWeek = vi.fn(async (s: unknown, _d: string) => s);
const cancelSchedule = vi.fn(async (_id: number) => schedules[0]);
const resumeSchedule = vi.fn(async (_id: number) => schedules[0]);
const updateSchedule = vi.fn(async (_id: number, _p: Record<string, unknown>) => schedules[0]);

vi.mock("../lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/schedules")>()),
  fetchSchedules: vi.fn(async () => schedules),
  createSchedule: (input: CreateInput) => createSchedule(input),
  setOwnJars: (id: number, own: boolean) => setOwnJars(id, own),
  fulfilPickup: (i: Record<string, unknown>) => fulfilPickup(i),
  skipWeek: (sch: unknown, d: string) => skipWeek(sch, d),
  cancelSchedule: (id: number) => cancelSchedule(id),
  resumeSchedule: (id: number) => resumeSchedule(id),
  updateSchedule: (id: number, p: Record<string, unknown>) => updateSchedule(id, p),
}));

vi.mock("../lib/payment-methods", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/payment-methods")>()),
  fetchPaymentMethods: vi.fn(async () => [
    { code: "Cash", label: "Cash", active: true, sort_order: 10, business_id: 5 },
    { code: "Venmo", label: "Venmo", active: true, sort_order: 20, business_id: 5 },
  ]),
}));

const startingSchedules = schedules;
afterEach(() => {
  cleanup();
  schedules = startingSchedules;
  for (const f of [createSchedule, setOwnJars, fulfilPickup, skipWeek, cancelSchedule, resumeSchedule, updateSchedule]) f.mockClear();
});

const mount = async () => {
  const { default: StoreSchedules } = await import("./StoreSchedules");
  render(
    <MemoryRouter>
      <StoreSchedules />
    </MemoryRouter>,
  );
  await screen.findByText("On the schedule");
};

const row = (customer: string, product: string) =>
  [...document.querySelectorAll<HTMLElement>(".grid-row--body")].find(
    (r) => r.textContent?.includes(customer) && r.textContent?.toLowerCase().includes(product.toLowerCase()),
  )!;
/** The row and whatever is open under it. */
const block = (customer: string, product: string) => row(customer, product).closest(".weekly-row") as HTMLElement;
const menuFor = (customer: string, product: string) =>
  within(row(customer, product)).getByRole("button", { name: /^More for/ });
const choose = (customer: string, product: string, item: RegExp) => {
  fireEvent.click(menuFor(customer, product));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
};

describe("Schedules · whose jars", () => {
  it("says on each milk pickup whose jars it goes home in", async () => {
    await mount();
    expect(row("Meghan Suchomski", "Milk").textContent).toContain("your jars");
    expect(row("Tom Vollmer", "Milk").textContent).toContain("their own jars");
    // Eggs don't go home in jars, so there's nothing to say or to switch.
    expect(row("Tom Vollmer", "Eggs").textContent).not.toMatch(/jars/);
  });

  it("switches a pickup to the customer's own jars, and back", async () => {
    await mount();
    choose("Meghan Suchomski", "Milk", /^Switch to their own jars/);
    await waitFor(() => expect(setOwnJars).toHaveBeenCalledWith(1, true));

    choose("Tom Vollmer", "Milk", /^Switch to your jars/);
    await waitFor(() => expect(setOwnJars).toHaveBeenCalledWith(2, false));
  });

  it("doesn't offer a jar switch for something that isn't sold in jars", async () => {
    await mount();
    fireEvent.click(menuFor("Tom Vollmer", "Eggs"));
    expect(screen.queryByRole("menuitem", { name: /jars/ })).toBeNull();
  });

  it("asks about jars when setting up a milk pickup, and sends the answer", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "New standing order" }));
    const form = document.querySelector<HTMLElement>(".order-form")!;
    const [customer, product] = [...form.querySelectorAll("select")];
    fireEvent.change(customer, { target: { value: "cust-1" } });

    // Not offered until the product is one that goes home in jars.
    expect(screen.queryByLabelText("They bring their own jars")).toBeNull();
    fireEvent.change(product, { target: { value: "3" } });
    expect(screen.queryByLabelText("They bring their own jars")).toBeNull();
    fireEvent.change(product, { target: { value: "1" } });
    fireEvent.click(screen.getByLabelText("They bring their own jars"));

    fireEvent.change(form.querySelector('input[type="number"]')!, { target: { value: "1.5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(createSchedule).toHaveBeenCalledTimes(1));
    expect(createSchedule.mock.calls[0][0]).toMatchObject({ customerId: "cust-1", productId: 1, ownJars: true });
  });

  it("doesn't carry a ticked box over to a product with no jars", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "New standing order" }));
    const form = document.querySelector<HTMLElement>(".order-form")!;
    const [customer, product] = [...form.querySelectorAll("select")];
    fireEvent.change(customer, { target: { value: "cust-1" } });
    fireEvent.change(product, { target: { value: "1" } });
    fireEvent.click(screen.getByLabelText("They bring their own jars"));
    fireEvent.change(product, { target: { value: "3" } });

    fireEvent.change(form.querySelector('input[type="number"]')!, { target: { value: "2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(createSchedule).toHaveBeenCalledTimes(1));
    expect(createSchedule.mock.calls[0][0]).toMatchObject({ productId: 3, ownJars: false });
  });
});

describe("Weekly pickups · one button and a menu", () => {
  it("has one button per row and keeps the rest in the menu", async () => {
    await mount();
    const r = row("Meghan Suchomski", "Milk");
    const buttons = within(r).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(buttons).toEqual(["Picked up", "More for Meghan Suchomski's Wednesday pickup"]);
    fireEvent.click(menuFor("Meghan Suchomski", "Milk"));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
      expect.stringMatching(/^Skip /),
      "Switch to their own jars",
      "Change day, amount or note…",
      "Stop weekly order…",
    ]);
  });

  it("asks how it was paid when it's picked up, and records that", async () => {
    await mount();
    fireEvent.click(within(row("Meghan Suchomski", "Milk")).getByRole("button", { name: "Picked up" }));
    const panel = block("Meghan Suchomski", "Milk");
    // Filled in from the weekly order: 2 gallons at $10.
    expect((within(panel).getByLabelText(/Took/) as HTMLInputElement).value).toBe("2");
    expect((within(panel).getByLabelText("Paid by") as HTMLSelectElement).value).toBe("Cash");
    expect((within(panel).getByLabelText("Amount") as HTMLInputElement).value).toBe("20");
    fireEvent.change(within(panel).getByLabelText("Paid by"), { target: { value: "Venmo" } });
    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "Record pickup" }));
    });
    expect(fulfilPickup).toHaveBeenCalledWith({ scheduleId: 1, quantity: 2, paymentMethod: "Venmo", amountPaid: 20 });
  });

  it("records a pickup not paid yet with no payment", async () => {
    await mount();
    fireEvent.click(within(row("Meghan Suchomski", "Milk")).getByRole("button", { name: "Picked up" }));
    const panel = block("Meghan Suchomski", "Milk");
    fireEvent.change(within(panel).getByLabelText("Paid by"), { target: { value: "" } });
    fireEvent.change(within(panel).getByLabelText("Amount"), { target: { value: "" } });
    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "Record pickup" }));
    });
    expect(fulfilPickup).toHaveBeenCalledWith({ scheduleId: 1, quantity: 2, paymentMethod: null, amountPaid: null });
  });

  it("won't record a pickup of nothing", async () => {
    await mount();
    fireEvent.click(within(row("Meghan Suchomski", "Milk")).getByRole("button", { name: "Picked up" }));
    const panel = block("Meghan Suchomski", "Milk");
    fireEvent.change(within(panel).getByLabelText(/Took/), { target: { value: "0" } });
    expect(within(panel).getByText(/skip the week instead/)).toBeTruthy();
    expect((within(panel).getByRole("button", { name: "Record pickup" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("skips just the next week from the menu", async () => {
    await mount();
    choose("Meghan Suchomski", "Milk", /^Skip /);
    await waitFor(() => expect(skipWeek).toHaveBeenCalledTimes(1));
    expect((skipWeek.mock.calls[0][0] as { id: number }).id).toBe(1);
    expect(skipWeek.mock.calls[0][1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("changes the day, amount and note in place", async () => {
    await mount();
    choose("Meghan Suchomski", "Milk", /^Change day/);
    const panel = block("Meghan Suchomski", "Milk");
    fireEvent.change(within(panel).getByLabelText("Every"), { target: { value: "Saturday" } });
    fireEvent.change(within(panel).getByLabelText(/Amount/), { target: { value: "3" } });
    fireEvent.change(within(panel).getByLabelText("Note"), { target: { value: "gate code 4411" } });
    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    });
    expect(updateSchedule).toHaveBeenCalledWith(1, { quantity: 3, day: "Saturday", note: "gate code 4411" });
  });

  it("stops a weekly order only after asking", async () => {
    await mount();
    choose("Meghan Suchomski", "Milk", /^Stop weekly order/);
    expect(cancelSchedule).not.toHaveBeenCalled();
    const panel = block("Meghan Suchomski", "Milk");
    expect(within(panel).getByText(/Stop Meghan Suchomski's Wednesday pickup\?/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Keep it" }));
    expect(cancelSchedule).not.toHaveBeenCalled();
    choose("Meghan Suchomski", "Milk", /^Stop weekly order/);
    await act(async () => {
      fireEvent.click(within(block("Meghan Suchomski", "Milk")).getByRole("button", { name: "Yes, stop it" }));
    });
    expect(cancelSchedule).toHaveBeenCalledWith(1);
  });

  it("offers Resume, and nothing else, on a stopped weekly order", async () => {
    schedules = [{ ...startingSchedules[0], cancelled_at: "2026-12-01T00:00:00Z" }, ...startingSchedules.slice(1)];
    await mount();
    fireEvent.click(screen.getByLabelText(/Show 1 cancelled/));
    const r = row("Meghan Suchomski", "Milk");
    expect(within(r).getAllByRole("button").map((b) => b.textContent)).toEqual(["Resume"]);
    await act(async () => {
      fireEvent.click(within(r).getByRole("button", { name: "Resume" }));
    });
    expect(resumeSchedule).toHaveBeenCalledWith(1);
  });

  it("closes the menu with Escape and puts focus back on its button", async () => {
    await mount();
    const button = menuFor("Meghan Suchomski", "Milk");
    fireEvent.click(button);
    const menu = screen.getByRole("menu");
    expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Switch to their own jars");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

