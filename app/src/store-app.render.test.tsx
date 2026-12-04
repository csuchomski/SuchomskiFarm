// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The farm store's own site (StoreApp, built with VITE_STORE_ONLY). On its
 * domain every address is the store: someone following an old grazerbook
 * link, or typing a path, lands on the store's sign-in — never on the farm's
 * pages or on Grazerbook's own sign-in.
 */

let session: { user: { id: string; email: string } } | null = null;

vi.mock("./lib/auth", () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({ session, loading: false }),
  signOut: vi.fn(),
  signInWithPassword: vi.fn(),
}));

// Signed in, the store loads its shelves. Empty is enough to show it's the
// store and not something else.
vi.mock("./lib/customer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/customer")>()),
  fetchShop: vi.fn(async () => []),
  fetchShopFarmNames: vi.fn(async () => new Map()),
  fetchMyOrders: vi.fn(async () => []),
  fetchMyFarmIds: vi.fn(async () => new Set<number>()),
  fetchProfile: vi.fn(async () => null),
}));
vi.mock("./lib/schedules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/schedules")>()),
  fetchMySchedules: vi.fn(async () => []),
}));
vi.mock("./lib/payment-methods", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/payment-methods")>()),
  fetchShopPaymentMethods: vi.fn(async () => []),
}));
vi.mock("./lib/jars", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/jars")>()),
  fetchMyJars: vi.fn(async () => new Map()),
}));

afterEach(() => {
  cleanup();
  session = null;
  window.location.hash = "";
});

const open = async (hash: string) => {
  window.location.hash = hash;
  const { default: StoreApp } = await import("./StoreApp");
  render(<StoreApp />);
};

describe("The farm store's own site", () => {
  for (const hash of ["", "#/", "#/shop", "#/books/transactions", "#/animals/1103", "#/settings"]) {
    it(`opens the store's sign-in at ${hash || "the bare domain"}`, async () => {
      await open(hash);
      expect(await screen.findByText("Sign in to reserve what you want and see your pickups.")).toBeTruthy();
      expect(screen.queryByText(/Grazerbook/)).toBeNull();
    });
  }

  it("opens the store itself once signed in, whatever the address", async () => {
    session = { user: { id: "u1", email: "meghan@example.com" } };
    await open("#/books/transactions");
    expect(await screen.findByText("Fresh today")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pickup/ })).toBeTruthy();
  });
});
