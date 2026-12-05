import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A customer's own account: their name and phone, and deleting it — which
 * keeps it (migration 080). The database decides who may do what; these pin
 * what the shop sends it.
 */

const calls: { op: string; table?: string; fn?: string; values?: unknown; id?: unknown }[] = [];
/** How many rows the update found: 0 for a login whose profile row is gone. */
let updated = 1;
let rpcError: { message: string } | null = null;

vi.mock("./supabase", () => ({
  supabase: {
    rpc: (fn: string) => {
      calls.push({ op: "rpc", fn });
      return Promise.resolve({ data: null, error: rpcError });
    },
    from: (table: string) => ({
      update: (values: unknown) => ({
        eq: (_col: string, id: unknown) => ({
          select: () => {
            calls.push({ op: "update", table, values, id });
            return Promise.resolve({ data: updated ? [{ id }] : [], error: null });
          },
        }),
      }),
      insert: (values: unknown) => {
        calls.push({ op: "insert", table, values });
        return Promise.resolve({ error: null });
      },
    }),
  },
}));

const load = () => import("./customer");

afterEach(() => {
  calls.length = 0;
  updated = 1;
  rpcError = null;
});

describe("validateMyDetails", () => {
  it("wants a name, first or last", async () => {
    const { validateMyDetails } = await load();
    expect(validateMyDetails({ firstName: " ", lastName: "", phone: "555" })).toBe("Tell us your name.");
    expect(validateMyDetails({ firstName: "", lastName: "Suchomski", phone: "" })).toBeNull();
    expect(validateMyDetails({ firstName: "Meghan", lastName: "", phone: "" })).toBeNull();
  });
});

describe("updateMyDetails", () => {
  it("writes name and phone only, trimmed, with a blank phone as none", async () => {
    const { updateMyDetails } = await load();
    await updateMyDetails("u1", "m@example.com", { firstName: " Meghan ", lastName: "Smith ", phone: "  " });
    expect(calls).toEqual([
      { op: "update", table: "profiles", id: "u1", values: { first_name: "Meghan", last_name: "Smith", phone: null } },
    ]);
  });

  it("creates the profile row when the login has none, as signing up would", async () => {
    updated = 0;
    const { updateMyDetails } = await load();
    await updateMyDetails("u1", "m@example.com", { firstName: "Cass", lastName: "", phone: "555-0142" });
    expect(calls[1]).toEqual({
      op: "insert",
      table: "profiles",
      values: { id: "u1", email: "m@example.com", role: "buyer", first_name: "Cass", last_name: "", phone: "555-0142" },
    });
  });
});

describe("deleting and restoring", () => {
  it("goes through the database's functions, never an update of the mark", async () => {
    const { deleteMyAccount, restoreMyAccount } = await load();
    await deleteMyAccount();
    await restoreMyAccount();
    expect(calls).toEqual([
      { op: "rpc", fn: "delete_my_account" },
      { op: "rpc", fn: "restore_my_account" },
    ]);
  });

  it("passes on what the database says when it refuses", async () => {
    rpcError = { message: "This account belongs to a farm in Grazerbook, so it can't be deleted from the store." };
    const { deleteMyAccount } = await load();
    await expect(deleteMyAccount()).rejects.toThrow(/belongs to a farm/);
  });
});
