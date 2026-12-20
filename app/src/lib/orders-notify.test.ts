import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Asking for the order emails (093). The order is already placed when this
 * runs, so it must never be the thing that fails: whatever the function or
 * the network does, the promise resolves.
 */

const invoke = vi.fn();
vi.mock("./supabase", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));

afterEach(() => invoke.mockReset());

describe("notifyOrderPlaced", () => {
  it("asks notify-order about that order", async () => {
    invoke.mockResolvedValue({ data: { owner: true, customer: true }, error: null });
    const { notifyOrderPlaced } = await import("./orders");
    await notifyOrderPlaced(4801);
    expect(invoke).toHaveBeenCalledWith("notify-order", { body: { orderId: 4801 } });
  });

  it("doesn't throw when the function answers with an error", async () => {
    invoke.mockResolvedValue({ data: null, error: new Error("500") });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { notifyOrderPlaced } = await import("./orders");
    await expect(notifyOrderPlaced(4801)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("doesn't throw when the network fails outright", async () => {
    invoke.mockRejectedValue(new TypeError("Failed to fetch"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { notifyOrderPlaced } = await import("./orders");
    await expect(notifyOrderPlaced(4801)).resolves.toBeUndefined();
    warn.mockRestore();
  });
});
