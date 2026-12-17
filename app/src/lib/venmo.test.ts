import { describe, expect, it } from "vitest";
import qrcode from "qrcode-generator";
import { qrPath, venmoNote, venmoPayLinks, venmoUser } from "./venmo";

describe("venmoUser", () => {
  it("reads the username off the farm's profile link, in the forms people copy", () => {
    expect(venmoUser("https://venmo.com/u/Chris-Suchomski")).toBe("Chris-Suchomski");
    expect(venmoUser("https://venmo.com/Chris-Suchomski")).toBe("Chris-Suchomski");
    expect(venmoUser("https://account.venmo.com/u/Chris-Suchomski")).toBe("Chris-Suchomski");
    expect(venmoUser("https://www.venmo.com/u/Chris_S2/")).toBe("Chris_S2");
  });

  it("finds no one in a link that isn't a person on Venmo", () => {
    expect(venmoUser("https://venmo.com/")).toBeNull();
    expect(venmoUser("https://venmo.com/pay")).toBeNull();
    expect(venmoUser("https://venmo.com/u/")).toBeNull();
    expect(venmoUser("https://venmo.com/about/brand")).toBeNull();
    expect(venmoUser("https://venmo.com.example.net/u/Chris")).toBeNull();
    expect(venmoUser("http://venmo.com/u/Chris")).toBeNull();
    expect(venmoUser("https://venmo.com/u/Chris%20S")).toBeNull();
    expect(venmoUser("not a link")).toBeNull();
  });
});

describe("venmoNote", () => {
  it("says what, how much, when and whose", () => {
    expect(
      venmoNote({ product: "Milk", quantity: 6, unit: "gallon", todayIso: "2026-12-17", farm: "Suchomski Family Farm" }),
    ).toBe("Milk pickup, 6 gallon, Dec 17 - Suchomski Family Farm");
  });

  it("dates it the local day, not the UTC one", () => {
    // A bare "2027-01-01" is UTC midnight, still 31 December in Wisconsin.
    expect(venmoNote({ product: "Eggs", quantity: 1, unit: "dozen", todayIso: "2027-01-01" })).toBe(
      "Eggs pickup, 1 dozen, Jan 1",
    );
  });

  it("rounds away floating-point dust in the quantity", () => {
    expect(venmoNote({ product: "Milk", quantity: 0.1 + 0.2, unit: "gallon", todayIso: "2026-12-17" })).toMatch(
      /, 0\.3 gallon,/,
    );
  });
});

describe("venmoPayLinks", () => {
  const note = "Milk pickup, 6 gallon, Dec 17 - Suchomski Family Farm";
  const links = venmoPayLinks("Chris-Suchomski", 60, note);

  it("builds the phone link: the farm, the amount to the cent, and the note", () => {
    const url = new URL(links.app);
    expect(url.origin + url.pathname).toBe("https://venmo.com/Chris-Suchomski");
    expect(url.searchParams.get("txn")).toBe("pay");
    expect(url.searchParams.get("amount")).toBe("60.00");
    expect(url.searchParams.get("note")).toBe(note);
  });

  it("builds the website link with the same payment in it", () => {
    const url = new URL(links.web);
    expect(url.origin + url.pathname).toBe("https://account.venmo.com/pay");
    expect(url.searchParams.get("recipients")).toBe("Chris-Suchomski");
    expect(url.searchParams.get("amount")).toBe("60.00");
    expect(url.searchParams.get("note")).toBe(note);
  });

  it("keeps a note with & or # in it from breaking the link", () => {
    const url = new URL(venmoPayLinks("Chris-Suchomski", 12.5, "Milk & eggs #2").app);
    expect(url.searchParams.get("note")).toBe("Milk & eggs #2");
    expect(url.searchParams.get("amount")).toBe("12.50");
  });
});

describe("qrPath", () => {
  it("draws every dark module of the code, inside a quiet margin", () => {
    const text = venmoPayLinks("Chris-Suchomski", 60, "Milk pickup").app;
    const { size, d } = qrPath(text);

    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    expect(size).toBe(n + 4);

    let dark = 0;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) dark++;
    expect(d.match(/M/g)).toHaveLength(dark);
    // The top-left finder square starts two modules in, not at the edge.
    expect(d.startsWith("M2 2h1v1h-1z")).toBe(true);
  });
});
