// @vitest-environment jsdom
// The farm's clock, set before anything reads a date.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const zoneBefore = env.TZ;
env.TZ = "America/Chicago";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * When a milking happened, not only which day.
 *
 * Catching up after a couple of days, a milking could be given a date but not
 * a time, so the morning and evening ones were indistinguishable and the only
 * clock on the record was when it was typed in.
 */

const business = { id: 5, name: "Suchomski Family Farm", type: "farm" };
vi.mock("../lib/workspace", () => ({
  useWorkspace: () => ({
    loading: false, error: null, businesses: [business], business, modules: ["herd", "store"],
    farmId: "farm-1", role: "owner", userId: "u1", migrated: true, setBusinessId: vi.fn(),
  }),
}));
vi.mock("../lib/auth", () => ({
  useAuth: () => ({ session: { user: { id: "u1" } }, loading: false }),
  signOut: vi.fn(),
}));
vi.mock("../lib/herd", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/herd")>()),
  fetchAnimals: vi.fn(async () => [{ id: "cow-1", ear_tag: "12", barn_name: "Patience", class: "cow", status: "active" }]),
}));
vi.mock("../lib/lactations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/lactations")>()),
  fetchLactations: vi.fn(async () => [
    { id: "l1", animal_id: "cow-1", fresh_date: "2026-11-01", dry_off_date: null, lactation_number: 1 },
  ]),
}));

let records: Record<string, unknown>[] = [];
const recordMilkings = vi.fn(async (_input: Record<string, unknown>) => ({ records: [], batchId: 7, batchQuantity: 3 }));
vi.mock("../lib/milkings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/milkings")>()),
  fetchProductionRecords: vi.fn(async () => records),
  fetchMilkProduct: vi.fn(async () => ({ id: 1, name: "Milk", unit: "gallon" })),
  recordMilkings: (input: Record<string, unknown>) => recordMilkings(input),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Tuesday 9 December, 9:15 am Central.
  vi.setSystemTime(new Date("2026-12-09T15:15:00Z"));
  records = [];
  recordMilkings.mockClear();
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
  const { default: Milkings } = await import("./Milkings");
  render(
    <MemoryRouter>
      <Milkings />
    </MemoryRouter>,
  );
  await screen.findByLabelText("Quantity from Patience");
};
const dateBox = () => document.querySelector("input.milking-date[type=date]") as HTMLInputElement;
const timeBox = () => screen.getByLabelText("Time") as HTMLInputElement;
const recordButton = () => screen.getByRole("button", { name: /^Record/ });

describe("The milking time", () => {
  it("starts at the time on the clock", async () => {
    await mount();
    expect(timeBox().value).toBe("09:15");
  });

  it("records last night's milking this morning, at the time it happened", async () => {
    await mount();
    fireEvent.change(dateBox(), { target: { value: "2026-12-08" } });
    fireEvent.change(timeBox(), { target: { value: "18:30" } });
    fireEvent.change(screen.getByLabelText("Quantity from Patience"), { target: { value: "1.5" } });
    await act(async () => {
      fireEvent.click(recordButton());
    });
    expect(recordMilkings).toHaveBeenCalledTimes(1);
    const sent = recordMilkings.mock.calls[0][0];
    expect(sent.producedDate).toBe("2026-12-08");
    // 6:30 pm Central on the 8th is 00:30 UTC on the 9th.
    expect(sent.milkedAt).toBe("2026-12-09T00:30:00.000Z");
    expect(await screen.findByText(/milked 6:30 PM on 2026-12-08/)).toBeTruthy();
  });

  it("won't save a time later today that hasn't happened yet", async () => {
    await mount();
    fireEvent.change(timeBox(), { target: { value: "18:30" } });
    fireEvent.change(screen.getByLabelText("Quantity from Patience"), { target: { value: "1.5" } });
    expect(screen.getByText("Can't record a milking in the future.")).toBeTruthy();
    expect((recordButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("goes back to following the clock with Now", async () => {
    await mount();
    fireEvent.change(timeBox(), { target: { value: "06:00" } });
    vi.setSystemTime(new Date("2026-12-09T15:40:00Z"));
    fireEvent.click(screen.getByRole("button", { name: "Now" }));
    await waitFor(() => expect(timeBox().value).toBe("09:40"));
    expect(screen.queryByRole("button", { name: "Now" })).toBeNull();
  });

  it("saves the time it's saved at when the time was left alone", async () => {
    await mount();
    fireEvent.change(screen.getByLabelText("Quantity from Patience"), { target: { value: "1.4" } });
    vi.setSystemTime(new Date("2026-12-09T15:27:00Z"));
    await act(async () => {
      fireEvent.click(recordButton());
    });
    expect(recordMilkings.mock.calls[0][0].milkedAt).toBe("2026-12-09T15:27:00.000Z");
  });

  it("lists the day's milkings with their times, in order", async () => {
    records = [
      { id: "r1", animal_id: "cow-1", product_id: 1, product_name: "Milk", quantity: 1.5, unit: "gallon", produced_date: "2026-12-08", batch_id: 7, note: "", milked_at: "2026-12-09T00:30:00Z" },
      { id: "r2", animal_id: "cow-1", product_id: 1, product_name: "Milk", quantity: 1.4, unit: "gallon", produced_date: "2026-12-08", batch_id: 7, note: "", milked_at: "2026-12-08T12:10:00Z" },
      { id: "r3", animal_id: "cow-1", product_id: 1, product_name: "Milk", quantity: 1.5, unit: "gallon", produced_date: "2026-12-07", batch_id: 6, note: "", milked_at: null },
    ];
    await mount();
    fireEvent.change(dateBox(), { target: { value: "2026-12-08" } });
    expect(screen.getByText("Already recorded on 2026-12-08")).toBeTruthy();
    const times = [...document.querySelectorAll(".mono")].map((n) => n.textContent).filter((t) => /M$/.test(t ?? ""));
    expect(times).toEqual(["6:10 AM", "6:30 PM"]);
    fireEvent.change(dateBox(), { target: { value: "2026-12-07" } });
    expect(screen.getByText("no time")).toBeTruthy();
  });
});
