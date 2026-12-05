import { describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({ supabase: {} }));

/**
 * A customer deleting their account (080) stops their weekly pickups, so the
 * farmer is told — in the same list as reservations and pickups.
 */

const event = {
  id: 30,
  kind: "account_deleted" as const,
  customerId: "cass",
  productId: null,
  orderId: null,
  scheduleId: null,
  quantity: null,
  weekday: null,
  at: "2026-12-05T15:00:00Z",
  customerName: "Cass Lund",
  productName: null,
  unit: null,
};

describe("an account deleted, as an alert", () => {
  it("names them, says what it cancelled, and goes to their page", async () => {
    const { describeStoreEvent, STORE_KIND_LABEL } = await import("./store-alerts");
    expect(describeStoreEvent(event)).toEqual({
      title: "Cass Lund deleted their account",
      detail: "Any open reservations and weekly pickups were cancelled. Their history is kept",
      href: "/store/customers/cass",
    });
    expect(STORE_KIND_LABEL.account_deleted).toBe("Account");
  });

  it("counts in the one-line summary", async () => {
    const { summarize } = await import("./store-alerts");
    expect(summarize([{ kind: "reserved" }, { kind: "account_deleted" }])).toBe("1 reservation · 1 deleted account");
    expect(summarize([{ kind: "account_deleted" }, { kind: "account_deleted" }])).toBe("2 deleted accounts");
  });
});

describe("a new account to approve, as an alert", () => {
  it("names them, says they're waiting, and goes to their page", async () => {
    const { describeStoreEvent, STORE_KIND_LABEL, summarize } = await import("./store-alerts");
    expect(describeStoreEvent({ ...event, kind: "access_requested", customerName: "Dana Field", customerId: "dana" })).toEqual({
      title: "Dana Field signed up for the store",
      detail: "Waiting for you to approve them",
      href: "/store/customers/dana",
    });
    expect(STORE_KIND_LABEL.access_requested).toBe("New account");
    expect(summarize([{ kind: "access_requested" }, { kind: "reserved" }])).toBe("1 new account to approve · 1 reservation");
  });
});
