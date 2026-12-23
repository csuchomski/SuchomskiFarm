// @vitest-environment jsdom
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const zoneBefore = env.TZ;
env.TZ = "America/Chicago";

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Milking history on the Milkings page: how far back, which cow, which
 * lactation, and correcting a milking in place.
 */

const editMilking = vi.fn(async (_i: Record<string, unknown>) => ({}));
const removeMilking = vi.fn(async (_id: string) => undefined);
let editThrows: string | null = null;
vi.mock("../../lib/milkings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/milkings")>()),
  editMilking: (i: Record<string, unknown>) => {
    if (editThrows) throw new Error(editThrows);
    return editMilking(i);
  },
  removeMilking: (id: string) => removeMilking(id),
}));

const animals = [
  { id: "patience", ear_tag: "12", barn_name: "Patience", class: "cow", status: "active" },
  { id: "daisy", ear_tag: "14", barn_name: "Daisy", class: "cow", status: "active" },
] as never[];
const lactations = [
  { id: "l-p1", animal_id: "patience", lactation_number: 1, fresh_date: "2026-01-10", dry_off_date: "2026-10-01" },
  { id: "l-p2", animal_id: "patience", lactation_number: 2, fresh_date: "2026-11-15", dry_off_date: null },
  { id: "l-d1", animal_id: "daisy", lactation_number: 3, fresh_date: "2026-11-01", dry_off_date: null },
] as never[];
const rec = (id: string, animal_id: string, produced_date: string, quantity: number, milked_at: string | null = null, note = "") => ({
  id, animal_id, product_id: 1, product_name: "Milk", quantity, unit: "gallon", produced_date, batch_id: 7, note, milked_at,
});
const records = [
  rec("r1", "patience", "2026-12-10", 1.2, "2026-12-10T12:15:00Z", "kicked the bucket"),
  rec("r2", "daisy", "2026-12-10", 2),
  rec("r3", "patience", "2026-11-20", 1.4),
  rec("r4", "patience", "2026-06-01", 3),
];

const onChanged = vi.fn(async (_note: string) => undefined);
const onPickDay = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Friday 11 December, 9:00 am Central.
  vi.setSystemTime(new Date("2026-12-11T15:00:00Z"));
  editThrows = null;
  editMilking.mockClear();
  removeMilking.mockClear();
  onChanged.mockClear();
  onPickDay.mockClear();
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
  const { MilkingHistory } = await import("./MilkingHistory");
  render(
    <MilkingHistory
      records={records as never}
      animals={animals}
      lactations={lactations}
      unit="gallon"
      currentDate="2026-12-11"
      onPickDay={onPickDay}
      onChanged={onChanged}
    />,
  );
};
const heads = () => [...document.querySelectorAll(".milking-day__head")].map((b) => b.firstElementChild?.textContent);
const summary = () => document.querySelector(".milking-summary")?.textContent;

describe("How far back", () => {
  it("starts at a week, every day listed", async () => {
    await mount();
    expect(heads()).toHaveLength(7);
    expect(summary()).toBe("3.2 gallon · 2 milkings over 1 day · 3.2 gallon a day");
  });

  it("goes to 14 days, a month, and all time", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "14 days" }));
    expect(heads()).toHaveLength(14);
    fireEvent.click(screen.getByRole("button", { name: "1 month" }));
    // Long ranges list only the days with milk.
    expect(heads()).toEqual(["Yesterday · Thu, Dec 10", "Fri, Nov 20"]);
    fireEvent.click(screen.getByRole("button", { name: "All time" }));
    expect(heads()).toEqual(["Yesterday · Thu, Dec 10", "Fri, Nov 20", "Mon, Jun 1"]);
    expect(screen.getByRole("button", { name: "All time" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("Which cow, which lactation", () => {
  it("narrows to one cow", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "All time" }));
    fireEvent.change(screen.getByLabelText("Cow"), { target: { value: "daisy" } });
    expect(summary()).toBe("2 gallon · 1 milking over 1 day · 2 gallon a day");
    // Only her lactations are offered.
    const options = [...(screen.getByLabelText("Lactation") as HTMLSelectElement).options].map((o) => o.text);
    expect(options).toEqual(["All lactations", "lactation 3 · Nov 1, 2026 to now"]);
  });

  it("narrows to a lactation, and picks its cow", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "All time" }));
    fireEvent.change(screen.getByLabelText("Lactation"), { target: { value: "l-p1" } });
    expect((screen.getByLabelText("Cow") as HTMLSelectElement).value).toBe("patience");
    expect(heads()).toEqual(["Mon, Jun 1"]);
    // Another cow clears a lactation that isn't hers.
    fireEvent.change(screen.getByLabelText("Cow"), { target: { value: "daisy" } });
    expect((screen.getByLabelText("Lactation") as HTMLSelectElement).value).toBe("");
    // And it's Daisy's milk on screen, not Patience's old lactation.
    expect(summary()).toBe("2 gallon · 1 milking over 1 day · 2 gallon a day");
  });
});

describe("Correcting a milking", () => {
  const openPatience = () => fireEvent.click(screen.getByRole("button", { name: /Edit Patience's 1.2 gallon on 2026-12-10 at 6:15 AM/ }));
  // The row being corrected: the same row, its cells now fields.
  const editingRow = () => document.querySelector(".milking-row--editing") as HTMLElement;
  // The note has a field in its own column and, for phones, one under the
  // cow; they hold the same value.
  const field = (label: string) =>
    within(editingRow()).getAllByLabelText(label, { exact: false })[0] as HTMLInputElement;

  it("opens in place, each field in the cell its value was in", async () => {
    await mount();
    expect(screen.getAllByText("kicked the bucket").length).toBeGreaterThan(0);
    const row = screen.getByRole("button", { name: /Edit Patience's 1.2 gallon/ }).closest(".milking-row") as HTMLElement;
    const cellsBefore = row.querySelector(".grid-row")!.children.length;
    openPatience();
    // Same row element, same number of cells: nothing moved to a panel.
    expect(editingRow()).toBe(row);
    expect(row.querySelector(".grid-row")!.children.length).toBe(cellsBefore);
    const cells = [...row.querySelector(".grid-row")!.children];
    expect(within(cells[0] as HTMLElement).getByLabelText("Time")).toBeTruthy();
    expect(within(cells[1] as HTMLElement).getByLabelText("Cow")).toBeTruthy();
    // The amount and note fields are the cells themselves.
    expect(cells[2].getAttribute("aria-label")).toBe("Amount (gallon)");
    expect(cells[3].getAttribute("aria-label")).toBe("Note");
    expect(within(cells[4] as HTMLElement).getByRole("button", { name: "Save" })).toBeTruthy();
    expect(field("Cow").value).toBe("patience");
    expect(field("Amount").value).toBe("1.2");
    expect(field("Day").value).toBe("2026-12-10");
    expect(field("Time").value).toBe("06:15");
    expect(field("Note").value).toBe("kicked the bucket");
  });

  it("saves every field: cow, amount, day, time, note", async () => {
    await mount();
    openPatience();
    const set = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
    set("Cow", "daisy");
    set("Amount", "1.0");
    set("Day", "2026-12-09");
    set("Time", "18:30");
    set("Note", "");
    await act(async () => {
      fireEvent.click(within(editingRow()).getByRole("button", { name: "Save" }));
    });
    expect(editMilking).toHaveBeenCalledWith({
      id: "r1",
      animalId: "daisy",
      quantity: 1,
      producedDate: "2026-12-09",
      // 6:30 pm Central on the 9th.
      milkedAt: "2026-12-10T00:30:00.000Z",
      note: "",
    });
    expect(onChanged).toHaveBeenCalledWith("Corrected Daisy's milking: 1 gallon on 2026-12-09 at 6:30 PM.");
    expect(editingRow()).toBeNull();
  });

  it("clears the time when the box is emptied", async () => {
    await mount();
    openPatience();
    fireEvent.change(field("Time"), { target: { value: "" } });
    await act(async () => {
      fireEvent.click(within(editingRow()).getByRole("button", { name: "Save" }));
    });
    expect(editMilking.mock.calls[0][0].milkedAt).toBeNull();
  });

  it("won't save zero, and says why", async () => {
    await mount();
    openPatience();
    fireEvent.change(field("Amount"), { target: { value: "0" } });
    expect(within(editingRow()).getByText(/use Remove/)).toBeTruthy();
    expect((within(editingRow()).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the database's reason when stock can't cover it, and stays open", async () => {
    editThrows = "The milk from Dec 1 has all been sold, so there's none left to take back.";
    await mount();
    openPatience();
    fireEvent.change(field("Amount"), { target: { value: "1" } });
    await act(async () => {
      fireEvent.click(within(editingRow()).getByRole("button", { name: "Save" }));
    });
    expect(within(editingRow()).getByText(/all been sold/)).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("removes only after asking", async () => {
    await mount();
    openPatience();
    fireEvent.click(within(editingRow()).getByRole("button", { name: "Remove" }));
    expect(removeMilking).not.toHaveBeenCalled();
    expect(within(editingRow()).getByText("Take this milking off, and its milk out of stock?")).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(editingRow()).getByRole("button", { name: "Yes, remove" }));
    });
    expect(removeMilking).toHaveBeenCalledWith("r1");
    expect(onChanged).toHaveBeenCalledWith("Removed Patience's 1.2 gallon from 2026-12-10, and took it out of stock.");
  });

  it("puts a day on the entry sheet when it's tapped", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /Yesterday · Thu, Dec 10/ }));
    expect(onPickDay).toHaveBeenCalledWith("2026-12-10");
  });
});

describe("A note on a milking", () => {
  it("is in the note column on a wide screen and under the cow on a phone, never both", async () => {
    await mount();
    const row = screen.getByRole("button", { name: /Edit Patience's 1.2 gallon/ }).closest(".grid-row") as HTMLElement;
    const notes = [...row.querySelectorAll(".milking-row__note")];
    expect(notes.map((n) => n.textContent)).toEqual(["kicked the bucket", "kicked the bucket"]);
    // One copy for each screen size, each switched by the grid's own rules…
    expect(notes[0].classList.contains("show-sm")).toBe(true);
    expect(notes[1].classList.contains("hide-sm")).toBe(true);
    // …which a display set on the note's own class would beat, showing both
    // on a phone (it did: the note came up twice and Edit fell to a new line).
    // Read from disk: the test runner hands CSS imports over as empty stand-ins.
    const fs = (await import(/* @vite-ignore */ "node:fs" as string)) as {
      readFileSync: (path: string, encoding: "utf8") => string;
    };
    // From the app folder, where the test runner starts.
    const milkingsCss = fs.readFileSync("src/routes/milkings.css", "utf8");
    const rule = milkingsCss.match(/\.milking-row__note\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule![1]).not.toMatch(/\bdisplay\s*:/);
  });
});


describe("Milking history · a day's header", () => {
  const day = (n: number) =>
    Array.from({ length: n }, (_, i) => rec(`m${i}`, i % 2 ? "daisy" : "patience", "2026-12-10", 1));
  const headerOf = async (list: ReturnType<typeof rec>[]) => {
    const { MilkingHistory } = await import("./MilkingHistory");
    render(
      <MilkingHistory
        records={list as never}
        animals={animals}
        lactations={lactations}
        unit="gallon"
        currentDate="2026-12-11"
        onPickDay={onPickDay}
        onChanged={onChanged}
      />,
    );
    return [...document.querySelectorAll(".milking-day__head")].find((b) => b.textContent?.includes("Dec 10"))!
      .textContent;
  };

  it("leaves the count off for five milkings or fewer: the rows show them", async () => {
    expect(await headerOf(day(5))).toBe("Yesterday · Thu, Dec 105 gallon");
  });

  it("counts them past five", async () => {
    expect(await headerOf(day(6))).toBe("Yesterday · Thu, Dec 106 gallon · 6 milkings");
  });
});
