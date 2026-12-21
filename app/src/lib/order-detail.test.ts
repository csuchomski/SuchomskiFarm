import { describe, expect, it } from "vitest";
import { actorName, dayLabel, orderTimeline } from "./order-detail";
import type { RealOrder } from "./orders";

const OWNER = "owner-1";
const HELPER = "helper-1";
const ctx = {
  me: OWNER,
  customer: "Joe",
  unit: "gallon",
  people: [
    { userId: OWNER, name: "Chris Suchomski" },
    { userId: HELPER, name: "Thomas Suchomski" },
  ],
};
const order = (over: Partial<RealOrder>): RealOrder => ({
  id: 4791, customer_id: "joe", product_id: 1, quantity: 1, status: "reserved",
  reserved_date: "2026-12-16T23:43:39Z", picked_up_date: null, cancelled_date: null,
  unit_price: null, total_cost: null, amount_paid: null, payment_method: null, business_id: 5,
  schedule_id: null, ...over,
});

describe("actorName", () => {
  it("names you, the customer, and the farm's people", () => {
    expect(actorName(OWNER, order({}), ctx)).toBe("you");
    expect(actorName("joe", order({}), ctx)).toBe("Joe");
    expect(actorName(HELPER, order({}), ctx)).toBe("Thomas Suchomski");
    expect(actorName("gone", order({}), ctx)).toBe("someone no longer on the farm");
  });

  it("says nothing rather than guessing when it isn't recorded", () => {
    expect(actorName(null, order({}), ctx)).toBeNull();
  });
});

describe("orderTimeline", () => {
  it("tells a customer's own order from one the farm placed for them", () => {
    expect(orderTimeline(order({ placed_by: "joe" }), ctx)[0].what).toBe("Placed by Joe, in the shop");
    expect(orderTimeline(order({ placed_by: OWNER }), ctx)[0].what).toBe("Placed by you for Joe");
    expect(orderTimeline(order({ placed_by: null }), ctx)[0].what).toBe("Placed — who placed it isn't recorded");
  });

  it("runs placed, emails, picked up in the order they happened, with what was paid", () => {
    const t = orderTimeline(
      order({
        status: "completed", placed_by: "joe", picked_up_by: OWNER,
        owner_notified_at: "2026-12-16T23:43:41Z", customer_notified_at: "2026-12-16T23:43:42Z",
        picked_up_date: "2026-12-20T16:35:58Z", amount_paid: 10, payment_method: "Venmo",
      }),
      ctx,
    );
    expect(t.map((e) => e.key)).toEqual(["placed", "owner-email", "customer-email", "picked-up"]);
    expect(t[2].what).toBe("Confirmation emailed to Joe");
    expect(t[3].what).toBe("Picked up, marked by you");
    expect(t[3].detail).toBe("1 gallon · Paid $10.00 Venmo");
  });

  it("puts steps in the order they happened, whatever order they're recorded in", () => {
    // Cancelled straight away, and the confirmation went out after.
    const t = orderTimeline(
      order({
        status: "cancelled", placed_by: "joe", cancelled_by: "joe",
        cancelled_date: "2026-12-16T23:43:50Z", customer_notified_at: "2026-12-16T23:44:30Z",
      }),
      ctx,
    );
    expect(t.map((e) => e.key)).toEqual(["placed", "cancelled", "customer-email"]);
  });

  it("says when nothing was paid", () => {
    const t = orderTimeline(order({ status: "completed", picked_up_date: "2026-12-20T16:35:58Z", picked_up_by: "joe" }), ctx);
    expect(t.at(-1)!.what).toBe("Picked up, marked by Joe");
    expect(t.at(-1)!.detail).toBe("1 gallon · Nothing recorded as paid");
  });

  it("tells a weekly pickup with no reservation as one step, not a reservation", () => {
    const t = orderTimeline(
      order({
        status: "completed", schedule_id: 257, placed_by: OWNER, picked_up_by: OWNER,
        reserved_date: "2026-12-20T18:00:00Z", picked_up_date: "2026-12-20T18:00:00Z",
      }),
      ctx,
    );
    expect(t.map((e) => e.key)).toEqual(["picked-up"]);
    expect(t[0].what).toBe("Handed over as a weekly pickup, with no reservation, marked by you");
  });

  it("names who cancelled, or says it isn't recorded", () => {
    const at = { status: "cancelled", cancelled_date: "2026-12-17T00:01:46Z" };
    expect(orderTimeline(order({ ...at, cancelled_by: "joe" }), ctx).at(-1)!.what).toBe("Cancelled by Joe");
    expect(orderTimeline(order({ ...at, cancelled_by: null }), ctx).at(-1)!.what).toBe(
      "Cancelled — who cancelled it isn't recorded",
    );
  });
});

describe("orderTimeline · a changed reservation", () => {
  const changed = { original_quantity: 1, changed_at: "2026-12-18T15:00:00Z", changed_by: OWNER, placed_by: "joe" };

  it("says what it was changed from and to, and by whom, between placed and picked up", () => {
    const t = orderTimeline(order({ ...changed, quantity: 2.5 }), ctx);
    expect(t.map((e) => e.key)).toEqual(["placed", "changed"]);
    expect(t[1].what).toBe("Changed from 1 gallon to 2.5 gallon by you");
  });

  it("after a pickup says only what it was first, since the quantity is now what was collected", () => {
    const t = orderTimeline(
      order({ ...changed, quantity: 2, status: "completed", picked_up_date: "2026-12-20T15:00:00Z", amount_paid: 20 }),
      ctx,
    );
    expect(t.map((e) => e.key)).toEqual(["placed", "changed", "picked-up"]);
    expect(t[1].what).toBe("Changed by you — first reserved as 1 gallon");
  });

  it("isn't there for an order never changed", () => {
    expect(orderTimeline(order({ placed_by: "joe" }), ctx).some((e) => e.key === "changed")).toBe(false);
  });
});

describe("dayLabel", () => {
  it("reads a produced date as that day, not the UTC midnight before it", () => {
    expect(dayLabel("2026-12-06")).toBe("Sun, Dec 6");
    expect(dayLabel("2027-01-01")).toBe("Fri, Jan 1");
  });
});
