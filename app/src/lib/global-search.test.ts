import { describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({ supabase: {} }));

import { pageItems, scoreItem, searchItems, type SearchItem } from "./global-search";

/**
 * The top bar's search: what it can find, and which match comes first.
 */

const item = (over: Partial<SearchItem>): SearchItem => ({
  kind: "animal",
  label: "Patience",
  detail: "Tag 12",
  to: "/animals/12",
  also: ["12"],
  ...over,
});

describe("matching", () => {
  it("finds a name from its first letters, whatever the case", () => {
    expect(scoreItem(item({}), "pat")).toBeGreaterThan(0);
    expect(scoreItem(item({}), "PATIENCE")).toBe(100);
    expect(scoreItem(item({}), "xyz")).toBe(0);
  });

  it("finds an animal by tag, and a customer by email or phone digits", () => {
    expect(scoreItem(item({}), "12")).toBeGreaterThan(0);
    const cass = item({ kind: "customer", label: "Cass Lund", also: ["cass@example.com", "555-0142"] });
    expect(scoreItem(cass, "cass@ex")).toBeGreaterThan(0);
    expect(scoreItem(cass, "5550142")).toBeGreaterThan(0);
    expect(scoreItem(cass, "lund")).toBeGreaterThan(0);
  });

  it("finds a customer by their number as typed or as it's shown", async () => {
    const { formatPhone } = await import("./phone");
    const typed = "4146988390";
    const zig = item({ kind: "customer", label: "Chris Zignego", also: [typed, formatPhone(typed)] });
    expect(scoreItem(zig, "(414) 698")).toBeGreaterThan(0);
    expect(scoreItem(zig, "4146988")).toBeGreaterThan(0);
  });

  it("puts the whole name first, then the start of a name, then a word inside one", () => {
    const items = [
      item({ label: "Big Patty", to: "/a" }),
      item({ label: "Patty", to: "/b" }),
      item({ label: "Pattycake", to: "/c" }),
    ];
    expect(searchItems(items, "patty").map((i) => i.to)).toEqual(["/b", "/c", "/a"]);
  });

  it("finds nothing for an empty query, and stops at the limit", () => {
    expect(searchItems([item({})], "  ")).toEqual([]);
    const many = Array.from({ length: 20 }, (_, n) => item({ label: `Cow ${n}`, to: `/${n}` }));
    expect(searchItems(many, "cow", 8)).toHaveLength(8);
  });
});

describe("pages", () => {
  it("offers the pages this business has, folded ones included, and not another module's", () => {
    const farm = pageItems(["herd", "store", "books"]).map((p) => p.label);
    expect(farm).toEqual(expect.arrayContaining(["Today", "Alerts", "Settings", "Animals", "Lactations", "Calvings", "Forecast", "Customers", "Transactions"]));
    const rental = pageItems(["books"]).map((p) => p.label);
    expect(rental).not.toContain("Animals");
    expect(rental).not.toContain("Lactations");
    expect(rental).toContain("Transactions");
  });

  it("lists each page once", () => {
    const tos = pageItems(["herd", "store", "books"]).map((p) => p.to);
    expect(new Set(tos).size).toBe(tos.length);
  });
});
