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

  it("shows the last week, newest first, gaps included, each day in the order milked", async () => {
    const rec = (id: string, produced_date: string, quantity: number, milked_at: string | null) => ({
      id, animal_id: "cow-1", product_id: 1, product_name: "Milk", quantity, unit: "gallon", produced_date, batch_id: 7, note: "", milked_at,
    });
    records = [
      rec("r1", "2026-12-08", 1.5, "2026-12-09T00:30:00Z"),
      rec("r2", "2026-12-08", 1.4, "2026-12-08T12:10:00Z"),
      rec("r3", "2026-12-07", 1.5, null),
      // Eight days back: outside the week.
      rec("r4", "2026-12-01", 1.5, null),
    ];
    await mount();
    const days = [...document.querySelectorAll(".milking-day__head")].map((b) => b.textContent);
    expect(days).toEqual([
      "Today · Wed, Dec 9nothing recorded",
      "Yesterday · Tue, Dec 82.9 gallon · 2 milkings",
      "Mon, Dec 71.5 gallon · 1 milking",
      "Sun, Dec 6nothing recorded",
      "Sat, Dec 5nothing recorded",
      "Fri, Dec 4nothing recorded",
      "Thu, Dec 3nothing recorded",
    ]);
    const dec8 = document.querySelectorAll(".milking-day")[1];
    const times = [...dec8.querySelectorAll(".mono")].map((n) => n.textContent).filter((t) => /M$/.test(t ?? ""));
    expect(times).toEqual(["6:10 AM", "6:30 PM"]);
    expect(document.querySelectorAll(".milking-day")[2].textContent).toContain("no time");
  });

  it("sets the date to a day when it's tapped", async () => {
    await mount();
    const yesterday = screen.getByRole("button", { name: /Yesterday · Tue, Dec 8/ });
    expect(yesterday.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(yesterday);
    expect(dateBox().value).toBe("2026-12-08");
    expect(yesterday.getAttribute("aria-pressed")).toBe("true");
  });

  it("has Record under the amounts, not up in the page header", async () => {
    await mount();
    const box = screen.getByLabelText("Quantity from Patience");
    const button = recordButton();
    expect(button.closest(".page-header")).toBeNull();
    expect(box.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // What it says comes up next to it.
    fireEvent.change(box, { target: { value: "1.25" } });
    await act(async () => {
      fireEvent.click(button);
    });
    const saved = await screen.findByRole("status");
    expect(saved.textContent).toMatch(/^Saved — 1.25 milk milked/);
    expect(button.compareDocumentPosition(saved) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
