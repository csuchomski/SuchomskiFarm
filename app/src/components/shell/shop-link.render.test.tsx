// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

/**
 * "Farm store" in Grazerbook: the farm's own site when it has one, so the
 * farmer sees the store their customers see; otherwise the store here.
 */

let business = { id: 5, name: "Suchomski Family Farm", type: "farm" };

vi.mock("../../lib/workspace", () => ({
  useWorkspace: () => ({
    loading: false, error: null, businesses: [business], business,
    modules: ["herd", "store", "books"], farmId: "farm-1", role: "owner",
    userId: "u1", migrated: true, setBusinessId: vi.fn(),
  }),
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("../../lib/store-alerts", () => ({ useStoreAlertCount: () => null }));

afterEach(() => {
  cleanup();
  business = { id: 5, name: "Suchomski Family Farm", type: "farm" };
});

const openRail = async () => {
  const { Rail } = await import("./Rail");
  render(
    <MemoryRouter>
      <Rail />
    </MemoryRouter>,
  );
  return screen.getByText("Farm store ↗").closest("a")!;
};

describe("The menu's Farm store link", () => {
  it("goes to suchomskifarm.com/store for Suchomski Family Farm, in a new tab", async () => {
    const link = await openRail();
    expect(link.getAttribute("href")).toBe("https://suchomskifarm.com/store/");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("stays inside Grazerbook for a farm with no site of its own", async () => {
    business = { id: 13, name: "Rocky Ridge Farm", type: "farm" };
    const link = await openRail();
    expect(link.getAttribute("href")).toBe("/shop");
    expect(link.getAttribute("target")).toBeNull();
  });
});

describe("The store pages' own mentions of the shop", () => {
  it("point at the farm's own site too", async () => {
    const { ShopLink } = await import("./ShopLink");
    render(
      <MemoryRouter>
        <ShopLink>shop</ShopLink>
      </MemoryRouter>,
    );
    expect(screen.getByText("shop").closest("a")!.getAttribute("href")).toBe("https://suchomskifarm.com/store/");
  });
});
