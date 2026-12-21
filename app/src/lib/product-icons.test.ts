import { describe, expect, it } from "vitest";
import { iconFor } from "./product-icons";

describe("iconFor", () => {
  it("uses the icon chosen", () => {
    expect(iconFor({ icon: "honey", name: "Milk", type_code: "milk" })).toBe("honey");
  });

  it("reads the names saved before the keys", () => {
    expect(iconFor({ icon: "Milk" })).toBe("milk");
    expect(iconFor({ icon: "Egg" })).toBe("eggs");
  });

  it("works one out from the name when none is set", () => {
    expect(iconFor({ name: "Ribeye", type_code: "meat" })).toBe("beef");
    expect(iconFor({ name: "Lamb", type_code: "meat" })).toBe("lamb");
    expect(iconFor({ name: "Cheese", type_code: "milk" })).toBe("cheese");
    expect(iconFor({ name: "Yogurt", type_code: "milk" })).toBe("yogurt");
    expect(iconFor({ name: "Bacon" })).toBe("pork");
  });

  it("falls back to its type, then to a plain box", () => {
    expect(iconFor({ name: "Special cut", type_code: "meat" })).toBe("beef");
    expect(iconFor({ name: "Bundle", type_code: "other" })).toBe("other");
    expect(iconFor({ icon: "nonsense", name: "Thing" })).toBe("other");
  });
});
