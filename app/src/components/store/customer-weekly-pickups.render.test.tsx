// @vitest-environment jsdom
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const zoneBefore = env.TZ;
env.TZ = "America/Chicago";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A weekly pickup set up from the customer's own page. Standing orders could
 * only be made on the Schedules page, which wasn't on the menu.
 */

type Row = Record<string, unknown>;
let schedules: Row[] = [];
const createSchedule = vi.fn(async (input: Row) => {
  const row = {
    id: 300, customer_id: input.customerId, product_id: input.productId, quantity: input.quantity, day: input.day,
    start_date: input.startDate, skipped_dates: [], fulfilled_dates: [], cancelled_at: null, business_id: 5, note: "",
    own_jars: input.ownJars === true,
  };
  schedules = [...schedules, row];
  return row;
});
const cancelSchedule = vi.fn(async (id: number) => {
  schedules = schedules.map((s) => (s.id === id ? { ...s, cancelled_at: "2026-12-09T16:00:00Z" } : s));
  return schedules.find((s) => s.id === id);
});
const updateSchedule = vi.fn(async (id: number, patch: Row) => {
  schedules = schedules.map((s) => (s.id === id ? { ...s, ...patch } : s));
  return schedules.find((s) => s.id === id);
});
const setOwnJars = vi.fn(async (id: number, own: boolean) => {
  schedules = schedules.map((s) => (s.id === id ? { ...s, own_jars: own } : s));
  return schedules.find((s) => s.id === id);
});
vi.mock("../../lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/schedules")>()),
  fetchSchedules: vi.fn(async () => schedules),
  createSchedule: (input: Row) => createSchedule(input),
  cancelSchedule: (id: number) => cancelSchedule(id),
  updateSchedule: (id: number, patch: Row) => updateSchedule(id, patch),
  setOwnJars: (id: number, own: boolean) => setOwnJars(id, own),
}));

const products = [
  { id: 3, name: "Eggs", unit: "dozen", price: 5, forecast_override: null, jars_per_unit: null, onHand: 0, claimed: 0, openToShop: 0, batches: [] },
  { id: 1, name: "Milk", unit: "gallon", price: 10, forecast_override: null, jars_per_unit: 2, onHand: 11, claimed: 0, openToShop: 11, batches: [] },
];

const onSaved = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Wednesday 9 December, 10:15 am Central.
  vi.setSystemTime(new Date("2026-12-09T16:15:00Z"));
  schedules = [];
  createSchedule.mockClear();
  cancelSchedule.mockClear();
  updateSchedule.mockClear();
  setOwnJars.mockClear();
  onSaved.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
afterAll(() => {
  if (zoneBefore === undefined) delete env.TZ;
  else env.TZ = zoneBefore;
});

const mount = async () => {
  const { CustomerWeeklyPickups } = await import("./CustomerWeeklyPickups");
  render(
    <MemoryRouter>
      <CustomerWeeklyPickups businessId={5} customerId="cust-1" name="Chris Zignego" products={products} onSaved={onSaved} />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "Set up a weekly pickup" });
};

const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } });

describe("A customer's weekly pickup", () => {
  it("sets one up for this customer, milk picked to start with", async () => {
    await mount();
    expect(await screen.findByText(/None\. A weekly pickup holds their milk/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set up a weekly pickup" }));
    expect((screen.getByLabelText("Product") as HTMLSelectElement).value).toBe("1");
    choose("Every", "Saturday");
    choose("How much", "2");
    fireEvent.click(screen.getByLabelText("They bring their own jars"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save weekly pickup" }));
    });
    expect(createSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: 5, customerId: "cust-1", productId: 1, quantity: 2, day: "Saturday", startDate: null, ownJars: true }),
    );
    expect(onSaved).toHaveBeenCalledWith("Chris Zignego picks up 2 gallon milk every Saturday, starting Sat, Dec 12.");
    expect(await screen.findByText("Every Saturday · 2 gallon milk")).toBeTruthy();
    expect(screen.getByText(/Next Sat, Dec 12, in 3 days · their own jars/)).toBeTruthy();
  });

  it("won't save until a day and an amount are given", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Set up a weekly pickup" }));
    const save = () => screen.getByRole("button", { name: "Save weekly pickup" }) as HTMLButtonElement;
    expect(screen.getByText("Pick a day of the week.")).toBeTruthy();
    expect(save().disabled).toBe(true);
    choose("Every", "Monday");
    expect(screen.getByText("How much every week?")).toBeTruthy();
    choose("How much", "0");
    expect(save().disabled).toBe(true);
    choose("How much", "1");
    expect(save().disabled).toBe(false);
  });

  it("doesn't offer own jars for something that isn't sold in jars", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Set up a weekly pickup" }));
    choose("Product", "3");
    expect(screen.queryByLabelText("They bring their own jars")).toBeNull();
  });

  it("lists only this customer's active pickups, and stops one after asking", async () => {
    const base = { product_id: 1, start_date: null, skipped_dates: [], fulfilled_dates: [], business_id: 5, note: "", own_jars: false };
    schedules = [
      { ...base, id: 1, customer_id: "cust-1", quantity: 1, day: "Thursday", cancelled_at: null },
      { ...base, id: 2, customer_id: "someone-else", quantity: 3, day: "Friday", cancelled_at: null },
      { ...base, id: 3, customer_id: "cust-1", quantity: 4, day: "Sunday", cancelled_at: "2026-11-01T00:00:00Z" },
    ];
    await mount();
    expect(await screen.findByText("Every Thursday · 1 gallon milk")).toBeTruthy();
    expect(screen.queryByText(/Every Friday/)).toBeNull();
    expect(screen.queryByText(/Every Sunday/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(cancelSchedule).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Yes, stop it" }));
    });
    expect(cancelSchedule).toHaveBeenCalledWith(1);
    await waitFor(() => expect(screen.queryByText("Every Thursday · 1 gallon milk")).toBeNull());
    expect(onSaved).toHaveBeenCalledWith("Stopped Chris Zignego's Thursday pickup. Pickups already made stay on record.");
  });
});

describe("Opening a weekly pickup", () => {
  const chris = {
    id: 257, customer_id: "cust-1", product_id: 1, quantity: 6, day: "Sunday", start_date: "2026-12-06",
    skipped_dates: ["2026-12-06"], fulfilled_dates: ["2026-12-13"], cancelled_at: null, business_id: 5, note: "", own_jars: true,
  };

  it("opens in place to show what it's set to, own jars included, and the weeks picked up", async () => {
    schedules = [chris];
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: /Every Sunday · 6 gallon milk/ }));
    expect((screen.getByLabelText("Day") as HTMLSelectElement).value).toBe("Sunday");
    expect((screen.getByLabelText("How much") as HTMLInputElement).value).toBe("6");
    expect((screen.getByLabelText("They bring their own jars") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Picked up: Sun, Dec 13\./)).toBeTruthy();
    expect(screen.getByText(/Skipped: Sun, Dec 6\./)).toBeTruthy();
  });

  it("says whose jars it goes home in without opening it", async () => {
    schedules = [chris, { ...chris, id: 258, day: "Wednesday", quantity: 1, own_jars: false }];
    await mount();
    expect(await screen.findByText(/their own jars/)).toBeTruthy();
    expect(screen.getByText(/your jars/)).toBeTruthy();
  });

  it("saves a change to own jars, the day and the amount", async () => {
    schedules = [chris];
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: /Every Sunday · 6 gallon milk/ }));
    fireEvent.click(screen.getByLabelText("They bring their own jars"));
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "Saturday" } });
    fireEvent.change(screen.getByLabelText("How much"), { target: { value: "4" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(updateSchedule).toHaveBeenCalledWith(257, { quantity: 4, day: "Saturday", note: "" });
    expect(setOwnJars).toHaveBeenCalledWith(257, false);
    expect(onSaved).toHaveBeenCalledWith("Saved Chris Zignego's weekly pickup: 4 gallon milk every Saturday, your jars.");
    expect(await screen.findByText("Every Saturday · 4 gallon milk")).toBeTruthy();
  });

  it("only sends what changed", async () => {
    schedules = [chris];
    await mount();
    fireEvent.click(await screen.findByRole("button", { name: /Every Sunday · 6 gallon milk/ }));
    fireEvent.click(screen.getByLabelText("They bring their own jars"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(updateSchedule).not.toHaveBeenCalled();
    expect(setOwnJars).toHaveBeenCalledWith(257, false);
  });
});

