// @vitest-environment jsdom
// The farm's clock: Central time, five or six hours behind UTC — the gap the
// bug fell into. Set before anything reads a date.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const zoneBefore = env.TZ;
env.TZ = "America/Chicago";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Which day a milking is filed under.
 *
 * Patience's Saturday-evening milking (8:24 pm) was filed under Sunday: the
 * page worked out "today" in UTC, which is already tomorrow after 6 pm
 * Central. Her record counts up to today, so the milk didn't show. And a
 * tab left open overnight offered Friday on Saturday morning.
 */

const business = { id: 5, name: "Suchomski Family Farm", type: "farm" };
vi.mock("../lib/workspace", () => ({
  useWorkspace: () => ({
    loading: false,
    error: null,
    businesses: [business],
    business,
    modules: ["herd", "store"],
    farmId: "farm-1",
    role: "owner",
    userId: "u1",
    migrated: true,
    setBusinessId: vi.fn(),
  }),
}));
vi.mock("../lib/auth", () => ({
  useAuth: () => ({ session: { user: { id: "u1" } }, loading: false }),
  signOut: vi.fn(),
}));
vi.mock("../lib/herd", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/herd")>()),
  fetchAnimals: vi.fn(async () => []),
}));
vi.mock("../lib/lactations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/lactations")>()),
  fetchLactations: vi.fn(async () => []),
}));
vi.mock("../lib/milkings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/milkings")>()),
  fetchProductionRecords: vi.fn(async () => []),
  fetchMilkProduct: vi.fn(async () => null),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// Back to the zone the other test files run in.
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
  return (await screen.findByLabelText("Date", { selector: "input" }).catch(() => null)) ??
    (document.querySelector("input.milking-date") as HTMLInputElement);
};

const comeBack = () =>
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });

describe("The milking date", () => {
  it("is the farm's day in the evening, not tomorrow's", async () => {
    // Saturday 6 December, 8:24 pm Central — already the 7th in UTC.
    vi.setSystemTime(new Date("2026-12-07T02:24:00Z"));
    const field = (await mount()) as HTMLInputElement;
    expect(field.value).toBe("2026-12-06");
    expect(field.max).toBe("2026-12-06");
  });

  it("moves on with the calendar when you come back to an open page the next day", async () => {
    // Opened Friday lunchtime…
    vi.setSystemTime(new Date("2026-12-05T18:53:00Z"));
    const field = (await mount()) as HTMLInputElement;
    expect(field.value).toBe("2026-12-05");
    // …and picked up again on Saturday morning.
    vi.setSystemTime(new Date("2026-12-06T13:07:00Z"));
    comeBack();
    expect(field.value).toBe("2026-12-06");
    expect(field.max).toBe("2026-12-06");
  });

  it("keeps a date you picked on purpose", async () => {
    vi.setSystemTime(new Date("2026-12-05T18:53:00Z"));
    const field = (await mount()) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "2026-12-04" } });
    vi.setSystemTime(new Date("2026-12-06T13:07:00Z"));
    comeBack();
    expect(field.value).toBe("2026-12-04");
  });
});
