import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Store approval (082): what the app asks the database, and what it makes
 * of the answers. The rules themselves are the database's.
 */

const calls: { rpc?: string; args?: unknown; table?: string; filter?: [string, unknown] }[] = [];
let rows: unknown[] = [];
let rpcAnswer: { data: unknown; error: { message: string } | null } = { data: "pending", error: null };

const invoked: { name: string; body: unknown }[] = [];
let invokeAnswer: { data: unknown; error: unknown } = { data: { status: "approved", emailed: true }, error: null };

vi.mock("./supabase", () => ({
  supabase: {
    functions: {
      invoke: (name: string, opts: { body: unknown }) => {
        invoked.push({ name, body: opts.body });
        return Promise.resolve(invokeAnswer);
      },
    },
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
  invoked.length = 0;
  invokeAnswer = { data: { status: "approved", emailed: true }, error: null };
});

describe("the customer's side", () => {
  it("asks a farm through the Edge Function, which emails the owner, and says where they stand", async () => {
    invokeAnswer = { data: { status: "pending", notified: true }, error: null };
    const { requestStoreAccess } = await load();
    expect(await requestStoreAccess(5)).toBe("pending");
    expect(invoked).toEqual([{ name: "request-store-access", body: { businessId: 5 } }]);
    expect(calls.filter((c) => c.rpc)).toEqual([]);
  });

  it("passes on the database's refusal in its own words, without asking again", async () => {
    const context = new Response(JSON.stringify({ error: "That farm has no store." }), { status: 400 });
    invokeAnswer = { data: null, error: Object.assign(new Error("non-2xx"), { context }) };
    const { requestStoreAccess } = await load();
    await expect(requestStoreAccess(99)).rejects.toThrow("That farm has no store.");
    expect(calls.filter((c) => c.rpc)).toEqual([]);
  });

  it("still joins the queue when the function can't be reached — only the email is lost", async () => {
    invokeAnswer = { data: null, error: new Error("Failed to send a request to the Edge Function") };
    rpcAnswer = { data: "pending", error: null };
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

  it("decides through the Edge Function, which emails someone newly approved", async () => {
    const { decideStoreAccess } = await load();
    expect(await decideStoreAccess(5, "c9", "approved")).toEqual({ emailed: true, emailNote: null });
    expect(invoked).toEqual([{ name: "decide-store-access", body: { businessId: 5, customerId: "c9", status: "approved" } }]);
    // Never the database function directly, which would skip the email.
    expect(calls.filter((c) => c.rpc)).toEqual([]);
  });

  it("says why no email went, and passes on a refusal in the function's words", async () => {
    const { decideStoreAccess } = await load();
    invokeAnswer = { data: { status: "approved", emailed: false, emailNote: "Email isn't set up yet." }, error: null };
    expect(await decideStoreAccess(5, "c9", "approved")).toEqual({ emailed: false, emailNote: "Email isn't set up yet." });
    const context = new Response(JSON.stringify({ error: "Only the farm's owner can approve customers." }), { status: 400 });
    invokeAnswer = { data: null, error: Object.assign(new Error("non-2xx"), { context }) };
    await expect(decideStoreAccess(5, "c9", "declined")).rejects.toThrow(/Only the farm's owner/);
  });

  it("words the farmer's note by what happened to the email", async () => {
    const { approvedNote } = await load();
    expect(approvedNote("Dana Field", { emailed: true, emailNote: null })).toBe(
      "Dana Field can shop at the store now. We emailed them to say so.",
    );
    expect(approvedNote("Dana Field", { emailed: false, emailNote: "They have no email address on file." })).toBe(
      "Dana Field can shop at the store now. No email went: They have no email address on file.",
    );
    expect(approvedNote("Dana Field", { emailed: false, emailNote: null })).toBe("Dana Field can shop at the store now.");
  });
});
