import { describe, expect, it } from "vitest";
import { DISCARD_REASONS, formatUnitPrice, validateDiscard, validateProduct, withWeeklyHold, type ProductDraft } from "./store-data";

const draft = (over: Partial<ProductDraft> = {}): ProductDraft => ({
  name: over.name ?? "Milk",
  unit: over.unit ?? "gallon",
  price: over.price ?? "10",
  forecastOverride: over.forecastOverride ?? "",
  typeCode: over.typeCode ?? "milk",
  icon: over.icon ?? "",
  hideWhenEmpty: over.hideWhenEmpty ?? false,
});

describe("validateProduct", () => {
  it("accepts a normal product", () => {
    expect(validateProduct(draft())).toBeNull();
  });

  it("needs a name and a unit", () => {
    expect(validateProduct(draft({ name: "  " }))).toMatch(/name/);
    expect(validateProduct(draft({ unit: "" }))).toMatch(/sold by/);
  });

  it("allows a product with no price yet", () => {
    // A product can exist before it's priced; the order screens already
    // show "—" for one.
    expect(validateProduct(draft({ price: "" }))).toBeNull();
  });

  it("rejects a negative or non-numeric price", () => {
    expect(validateProduct(draft({ price: "-1" }))).toMatch(/negative/);
    expect(validateProduct(draft({ price: "free" }))).toMatch(/has to be a number/);
  });

  it("allows a blank weekly figure, which means work it out from history", () => {
    expect(validateProduct(draft({ forecastOverride: "" }))).toBeNull();
  });

  it("rejects a negative weekly figure", () => {
    expect(validateProduct(draft({ forecastOverride: "-5" }))).toMatch(/can't be negative/);
  });

  it("accepts a price of zero, which is a real answer", () => {
    expect(validateProduct(draft({ price: "0" }))).toBeNull();
  });
});

describe("validateDiscard", () => {
  const base = { quantity: "2", reason: "Poured out", available: 5 };

  it("accepts a normal discard", () => {
    expect(validateDiscard(base)).toBeNull();
  });

  it("won't discard stock promised to an order", () => {
    // discard_inventory raises 'Not enough unreserved inventory' rather than
    // breaking a promise; this says so first, with the number.
    expect(validateDiscard({ ...base, quantity: "9" })).toMatch(/Only 5 unreserved/);
  });

  it("allows discarding everything unreserved", () => {
    expect(validateDiscard({ ...base, quantity: "5" })).toBeNull();
  });

  it("rejects zero and nonsense", () => {
    expect(validateDiscard({ ...base, quantity: "0" })).toMatch(/at least some/);
    expect(validateDiscard({ ...base, quantity: "lots" })).toMatch(/has to be a number/);
    expect(validateDiscard({ ...base, quantity: "" })).toMatch(/How much/);
  });

  it("rejects a reason the database would refuse", () => {
    // The function's check is exactly these four strings (088).
    expect(validateDiscard({ ...base, reason: "Spilled" })).toMatch(
      /Fed to bottle calf, Kept for the house, Fed to Pigs or Poured out/,
    );
    // The automatic leftover is written by the milking, never by hand.
    expect(validateDiscard({ ...base, reason: "Personal use" })).toMatch(/Pick a reason/);
    expect(validateDiscard({ ...base, reason: "" })).toMatch(/Pick a reason/);
  });

  it("accepts every reason the database allows, the calf and the house among them", () => {
    expect(DISCARD_REASONS).toEqual(["Fed to bottle calf", "Kept for the house", "Fed to Pigs", "Poured out"]);
    for (const reason of DISCARD_REASONS) {
      expect(validateDiscard({ ...base, reason })).toBeNull();
    }
  });
});

describe("formatUnitPrice", () => {
  it("reads as a price per unit", () => {
    expect(formatUnitPrice({ id: 1, name: "Milk", unit: "gallon", price: 8, forecast_override: null })).toBe(
      "$8.00 / gallon",
    );
  });

  it("says so when there's no price rather than showing $0.00", () => {
    expect(formatUnitPrice({ id: 1, name: "Milk", unit: "gallon", price: null, forecast_override: null })).toBe(
      "— / gallon",
    );
  });
});

describe("withWeeklyHold", () => {
  const batch = (id: number, produced_date: string, quantity: number, reserved = 0) => ({
    id, product_id: 1, produced_date, quantity, reserved, herd_animal_id: null,
  });

  it("moves the hold from available to reserved, oldest milk first", () => {
    const batches = [batch(3, "2026-12-24", 1.5), batch(2, "2026-12-23", 3), batch(1, "2026-12-22", 6, 1)];
    const got = withWeeklyHold({ onHand: 10.5, claimed: 1, openToShop: 9.5, batches }, 6);
    expect(got.reserved).toBe(7);
    expect(got.available).toBe(3.5);
    expect([...got.heldByBatch]).toEqual([[1, 5], [2, 1]]);
  });

  it("never holds more than there is", () => {
    const got = withWeeklyHold({ onHand: 4, claimed: 1, openToShop: 3, batches: [batch(1, "2026-12-22", 4, 1)] }, 6);
    expect(got.reserved).toBe(4);
    expect(got.available).toBe(0);
  });
});
