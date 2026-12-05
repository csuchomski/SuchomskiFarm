// The device is deliberately *not* in Chicago here: the helpers must give the
// farm's Central-time calendar whatever zone the phone or laptop is set to.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = "UTC";

import { describe, expect, it } from "vitest";
import { fromLocalInput, localDay, toLocalInput } from "./local-time";

describe("farm time is Central time, whatever the device says", () => {
  it("files an evening milking under the day it happened in Wisconsin", () => {
    // 8:45 pm CST on Dec 4 is 02:45 UTC on Dec 5.
    expect(localDay("2026-12-05T02:45:25Z")).toBe("2026-12-04");
    expect(localDay("2026-12-05T06:00:00Z")).toBe("2026-12-05");
  });

  it("follows daylight saving time", () => {
    // 8:23 pm CDT on Aug 17 is 01:23 UTC on Aug 18.
    expect(localDay("2026-08-18T01:23:00Z")).toBe("2026-08-17");
  });

  it("shows and reads back the farm's wall clock", () => {
    expect(toLocalInput("2026-08-14T12:30:00Z")).toBe("2026-08-14T07:30");
    expect(fromLocalInput("2026-08-14T07:30")).toBe("2026-08-14T12:30:00.000Z");
    expect(fromLocalInput("2026-12-04T20:45")).toBe("2026-12-05T02:45:00.000Z");
    expect(fromLocalInput("")).toBeNull();
  });

  it("round-trips across the spring-forward and fall-back changes", () => {
    for (const iso of ["2026-03-08T07:59:00.000Z", "2026-03-08T08:01:00.000Z", "2026-11-01T05:30:00.000Z", "2026-11-01T08:30:00.000Z"]) {
      expect(fromLocalInput(toLocalInput(iso))).toBe(iso);
    }
  });
});
