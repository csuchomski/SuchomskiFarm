import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Which farms have a store site of their own, and which farm a store build
 * is for.
 */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("a farm's own store site", () => {
  it("is suchomskifarm.com/store for Suchomski Family Farm", async () => {
    const { storeSiteFor } = await import("./store-sites");
    expect(storeSiteFor(5)).toBe("https://suchomskifarm.com/store/");
  });

  it("is nothing for a farm whose store is on Grazerbook, or with no farm", async () => {
    const { storeSiteFor } = await import("./store-sites");
    expect(storeSiteFor(13)).toBeNull();
    expect(storeSiteFor(31)).toBeNull();
    expect(storeSiteFor(null)).toBeNull();
    expect(storeSiteFor(undefined)).toBeNull();
  });
});

describe("the farm a store build is for", () => {
  it("comes from VITE_STORE_BUSINESS_ID", async () => {
    vi.stubEnv("VITE_STORE_BUSINESS_ID", "5");
    const { storeBuildFarm } = await import("./store-sites");
    expect(storeBuildFarm).toBe(5);
  });

  it("is none on grazerbook.com, or when the setting isn't a farm", async () => {
    vi.stubEnv("VITE_STORE_BUSINESS_ID", "");
    expect((await import("./store-sites")).storeBuildFarm).toBeNull();
    vi.resetModules();
    vi.stubEnv("VITE_STORE_BUSINESS_ID", "abc");
    expect((await import("./store-sites")).storeBuildFarm).toBeNull();
  });
});
