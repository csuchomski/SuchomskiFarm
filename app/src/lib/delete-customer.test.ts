import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The farm's Delete goes through the delete-customer Edge Function now, so
 * the customer's sign-in goes too (081). What the page sends it, and what it
 * makes of the answer.
 */

const invoked: { name: string; body: unknown }[] = [];
let answer: { data: unknown; error: unknown } = { data: { removed: "login" }, error: null };
const rpc = vi.fn();

vi.mock("./supabase", () => ({
  supabase: {
    functions: {
      invoke: (name: string, opts: { body: unknown }) => {
        invoked.push({ name, body: opts.body });
        return Promise.resolve(answer);
      },
    },
    // Never the old direct call, which left the sign-in behind.
    rpc: (...args: unknown[]) => rpc(...args),
  },
}));

afterEach(() => {
  invoked.length = 0;
  answer = { data: { removed: "login" }, error: null };
  rpc.mockClear();
});

describe("deleteCustomer", () => {
  it("asks the Edge Function, with the customer and the farm", async () => {
    const { deleteCustomer } = await import("./customers");
    expect(await deleteCustomer("cust-2", 5)).toBe("login");
    expect(invoked).toEqual([{ name: "delete-customer", body: { customerId: "cust-2", businessId: 5 } }]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says when only the profile, or only this farm's link, went", async () => {
    const { deleteCustomer } = await import("./customers");
    answer = { data: { removed: "profile" }, error: null };
    expect(await deleteCustomer("gate-1", 5)).toBe("profile");
    answer = { data: { removed: "from-farm" }, error: null };
    expect(await deleteCustomer("shared-1", 5)).toBe("from-farm");
  });

  it("passes on the function's own reason when it refuses", async () => {
    const { deleteCustomer } = await import("./customers");
    const context = new Response(
      JSON.stringify({ error: "Their login is on the farm's records (herd.meat_sales), so it can't be removed. Archive them instead." }),
      { status: 409 },
    );
    answer = { data: null, error: Object.assign(new Error("Edge Function returned a non-2xx status code"), { context }) };
    await expect(deleteCustomer("cust-1", 5)).rejects.toThrow(/on the farm's records .* Archive them instead/);
  });
});
