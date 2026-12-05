import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Store approval (082): what the app asks the database, and what it makes
 * of the answers. The rules themselves are the database's.
 */

const calls: { rpc?: string; args?: unknown; table?: string; filter?: [string, unknown] }[] = [];
let rows: unknown[] = [];
let rpcAnswer: { data: unknown; error: { message: string } | null } = { data: "pending", error: null };

vi.mock("./supabase", () => ({
  supabase: {
    rpc: (name: string, args: unknown) => {
      calls.push({ rpc: name, args });
      return Promise.resolve(rpcAnswer);
    },
    from: (table: string) => ({
      select: () => ({
        eq: (col: string, value: unknown) => {
          calls.push({ table, filter: [col, value] });
          return Promise.resolve({ data: rows, error: null });
        },
      }),
    }),
  },
}));

const load = () => import("./store-access");

afterEach(() => {
  calls.length = 0;
  rows = [];
  rpcAnswer = { data: "pending", error: null };
});

describe("the customer's side", () => {
  it("asks a farm, and says where they stand", async () => {
    const { requestStoreAccess } = await load();
    expect(await requestStoreAccess(5)).toBe("pending");
    expect(calls).toEqual([{ rpc: "request_store_access", args: { p_business_id: 5 } }]);
  });

  it("reads only their own standing, farm by farm", async () => {
    rows = [
      { business_id: 5, status: "approved" },
      { business_id: 13, status: "pending" },
    ];
    const { fetchMyStoreAccess } = await load();
    const mine = await fetchMyStoreAccess("u1");
    expect(calls).toEqual([{ table: "store_access", filter: ["customer_id", "u1"] }]);
    expect([...mine]).toEqual([
      [5, "approved"],
      [13, "pending"],
    ]);
  });
});

describe("the farm's side", () => {
  it("reads this farm's requests, by customer", async () => {
    rows = [{ customer_id: "c9", status: "pending", requested_at: "2026-12-05T10:00:00Z", decided_at: null }];
    const { fetchStoreAccess } = await load();
    const all = await fetchStoreAccess(5);
    expect(calls).toEqual([{ table: "store_access", filter: ["business_id", 5] }]);
    expect(all.get("c9")).toEqual({ status: "pending", requestedAt: "2026-12-05T10:00:00Z", decidedAt: null });
  });

  it("approves or declines through the database's function, and passes on a refusal", async () => {
    const { decideStoreAccess } = await load();
    rpcAnswer = { data: "approved", error: null };
    await decideStoreAccess(5, "c9", "approved");
    expect(calls[0]).toEqual({
      rpc: "decide_store_access",
      args: { p_business_id: 5, p_customer_id: "c9", p_status: "approved" },
    });
    rpcAnswer = { data: null, error: { message: "Only the farm's owner can approve customers." } };
    await expect(decideStoreAccess(5, "c9", "declined")).rejects.toThrow(/Only the farm's owner/);
  });
});
