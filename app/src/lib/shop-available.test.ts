import { describe, expect, it, vi } from "vitest";

const stats: { data: unknown; error: { message: string } | null } = { data: [], error: null };
const rows = [
  { id: 1, name: "Milk", unit: "gallon", price: 10, business_id: 5, type_code: "milk", jars_per_unit: "2", hide_when_empty: false },
  { id: 3, name: "Eggs", unit: "dozen", price: 7, business_id: 5, type_code: "eggs", jars_per_unit: null, hide_when_empty: false },
];
vi.mock("./supabase", () => ({
  supabase: {
    from: () => ({ select: () => ({ order: async () => ({ data: rows, error: null }) }) }),
    rpc: async (name: string) => (name === "product_stats" ? stats : { data: null, error: { message: "wrong rpc" } }),
  },
}));

import { fetchShop } from "./customer";

describe("fetchShop", () => {
  it("offers what's left after weekly holds, not everything unreserved", async () => {
    stats.data = [{ product_id: 1, on_hand: "10.500", scheduled_demand: "6.000", shoppable: "4.500" }];
    stats.error = null;
    const shop = await fetchShop();
    expect(shop.map((p) => [p.name, p.available])).toEqual([["Milk", 4.5], ["Eggs", 0]]);
  });

  it("says so when the figure can't be read, rather than showing everything sold out", async () => {
    stats.error = { message: "nope" };
    await expect(fetchShop()).rejects.toThrow("product_stats: nope");
  });
});
