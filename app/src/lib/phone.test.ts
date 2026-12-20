import { describe, expect, it } from "vitest";
import { formatPhone, telHref } from "./phone";

describe("formatPhone", () => {
  it("shows a US number one way however it was typed", () => {
    for (const typed of ["4146988390", "414-698-8390", "(414) 698-8390", "414.698.8390", "414 698 8390", "+1 414 698 8390", "1-414-698-8390", " 4146988390 "]) {
      expect(formatPhone(typed)).toBe("(414) 698-8390");
    }
  });

  it("keeps an extension", () => {
    expect(formatPhone("414-698-8390 x12")).toBe("(414) 698-8390 ext. 12");
    expect(formatPhone("4146988390 ext. 7")).toBe("(414) 698-8390 ext. 7");
  });

  it("leaves anything that isn't a US number as it was typed, rather than misreading it", () => {
    expect(formatPhone("698-8390")).toBe("698-8390");
    expect(formatPhone("+44 20 7946 0958")).toBe("+44 20 7946 0958");
    expect(formatPhone("call the barn")).toBe("call the barn");
  });

  it("is empty for nothing", () => {
    expect(formatPhone(null)).toBe("");
    expect(formatPhone("  ")).toBe("");
  });
});

describe("telHref", () => {
  it("dials a US number with its country code", () => {
    expect(telHref("(414) 698-8390")).toBe("tel:+14146988390");
    expect(telHref("1-414-698-8390")).toBe("tel:+14146988390");
    expect(telHref("+1 414 698 8390")).toBe("tel:+14146988390");
  });
});
