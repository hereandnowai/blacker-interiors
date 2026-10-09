import { describe, expect, it } from "vitest";
import { isTimeZone, utcToZonedInput, zonedToUtc } from "../src/zoned-time.js";

describe("zonedToUtc", () => {
  it("reads a local time on the workspace's clock", () => {
    expect(zonedToUtc("2026-10-12T10:30", "Asia/Kolkata")?.toISOString()).toBe("2026-10-12T05:00:00.000Z");
    expect(zonedToUtc("2026-10-12T10:30", "Asia/Dubai")?.toISOString()).toBe("2026-10-12T06:30:00.000Z");
    expect(zonedToUtc("2026-10-12T10:30:45", "UTC")?.toISOString()).toBe("2026-10-12T10:30:45.000Z");
    expect(zonedToUtc(" 2026-01-01T00:15 ", "Asia/Kolkata")?.toISOString()).toBe("2025-12-31T18:45:00.000Z");
  });

  it("follows daylight saving where the zone has it", () => {
    expect(zonedToUtc("2026-01-15T09:00", "Europe/London")?.toISOString()).toBe("2026-01-15T09:00:00.000Z");
    expect(zonedToUtc("2026-07-15T09:00", "Europe/London")?.toISOString()).toBe("2026-07-15T08:00:00.000Z");
    // 29 March 2026: clocks go from 01:00 to 02:00, so 01:30 does not exist; it lands an hour later.
    expect(zonedToUtc("2026-03-29T01:30", "Europe/London")?.toISOString()).toBe("2026-03-29T01:30:00.000Z");
    // 25 October 2026: 01:30 happens twice; the second one (winter time) is taken.
    expect(zonedToUtc("2026-10-25T01:30", "Europe/London")?.toISOString()).toBe("2026-10-25T01:30:00.000Z");
  });

  it("refuses text that is not a real date and time, and unknown zones", () => {
    for (const bad of [
      "",
      "tomorrow",
      "2026-02-31T10:00",
      "2026-13-01T10:00",
      "2026-10-12T25:00",
      "2026-10-12",
    ])
      expect(zonedToUtc(bad, "Asia/Kolkata")).toBeNull();
    expect(zonedToUtc("2026-10-12T10:30", "Mars/Olympus")).toBeNull();
    expect(zonedToUtc("2026-10-12T10:30", "")).toBeNull();
  });
});

describe("utcToZonedInput", () => {
  it("gives the value a datetime-local field expects, and round-trips", () => {
    const at = new Date("2026-10-12T05:00:00.000Z");
    expect(utcToZonedInput(at, "Asia/Kolkata")).toBe("2026-10-12T10:30");
    expect(utcToZonedInput(at, "Asia/Dubai")).toBe("2026-10-12T09:00");
    expect(utcToZonedInput(new Date("2026-10-12T19:00:00.000Z"), "Asia/Kolkata")).toBe("2026-10-13T00:30");
    for (const zone of ["Asia/Kolkata", "Asia/Dubai", "Europe/London", "America/New_York"])
      expect(zonedToUtc(utcToZonedInput(at, zone), zone)?.getTime()).toBe(at.getTime());
  });
});

describe("isTimeZone", () => {
  it("knows real zones from made-up ones", () => {
    expect(isTimeZone("Asia/Kolkata")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Not/AZone")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });
});
