import { describe, expect, it } from "vitest";
import {
  addWorkingMinutes,
  DEFAULT_FIRST_RESPONSE_MINUTES,
  DEFAULT_WORKING_CALENDAR,
  firstResponseMinutesSchema,
  workingCalendarSchema,
  type WorkingCalendar,
} from "../src/working-time.js";

const IST = "Asia/Kolkata";
const cal = DEFAULT_WORKING_CALENDAR; // Monday to Saturday, 09:30 to 18:30
/** A time on the Indian clock (UTC+5:30 all year) as an instant. */
const ist = (local: string): Date => new Date(`${local}:00+05:30`);
const due = (local: string, minutes: number, calendar: WorkingCalendar = cal, zone = IST): string =>
  addWorkingMinutes(ist(local), minutes, calendar, zone).toISOString();

describe("addWorkingMinutes", () => {
  it("adds plain time inside the working day, keeping the seconds", () => {
    // Monday 12 October 2026.
    expect(due("2026-10-12T10:00", 120)).toBe(ist("2026-10-12T12:00").toISOString());
    const precise = new Date("2026-10-12T04:30:45.123Z"); // 10:00:45 in India
    expect(addWorkingMinutes(precise, 30, cal, IST).toISOString()).toBe("2026-10-12T05:00:45.123Z");
    expect(due("2026-10-12T16:30", 120)).toBe(ist("2026-10-12T18:30").toISOString()); // ends exactly at closing
  });

  it("starts the clock at opening time for a lead that arrives before or after hours", () => {
    expect(due("2026-10-12T07:00", 120)).toBe(ist("2026-10-12T11:30").toISOString());
    expect(due("2026-10-12T21:15", 120)).toBe(ist("2026-10-13T11:30").toISOString());
    expect(due("2026-10-12T18:30", 1)).toBe(ist("2026-10-13T09:31").toISOString());
  });

  it("carries what is left over to the next working day", () => {
    expect(due("2026-10-12T17:30", 120)).toBe(ist("2026-10-13T10:30").toISOString());
    // Three full nine-hour days and a bit: Monday 09:30 plus 28 working hours is Thursday 10:30.
    expect(due("2026-10-12T09:30", 28 * 60)).toBe(ist("2026-10-15T10:30").toISOString());
  });

  it("skips the weekly day off and holidays, dated or yearly", () => {
    // Saturday 17 October 17:30: one hour that day, the rest on Monday (Sunday is off).
    expect(due("2026-10-17T17:30", 120)).toBe(ist("2026-10-19T10:30").toISOString());
    expect(due("2026-10-18T11:00", 60)).toBe(ist("2026-10-19T10:30").toISOString());
    const withHolidays: WorkingCalendar = { ...cal, holidays: ["2026-10-19", "10-20"] };
    expect(due("2026-10-17T17:30", 120, withHolidays)).toBe(ist("2026-10-21T10:30").toISOString());
    // The yearly one applies in other years too; the dated one does not.
    expect(due("2027-10-19T10:00", 60, withHolidays)).toBe(ist("2027-10-19T11:00").toISOString());
    expect(due("2027-10-20T10:00", 60, withHolidays)).toBe(ist("2027-10-21T10:30").toISOString());
  });

  it("uses the workspace's own week and clock", () => {
    const uae: WorkingCalendar = { days: [1, 2, 3, 4, 5], start: "08:00", end: "17:00", holidays: [] };
    // Friday 16 October 2026, 16:30 in Dubai (UTC+4): half an hour on Friday, the rest on Monday.
    const from = new Date("2026-10-16T16:30:00+04:00");
    expect(addWorkingMinutes(from, 120, uae, "Asia/Dubai").toISOString()).toBe(
      new Date("2026-10-19T09:30:00+04:00").toISOString(),
    );
    // The same instant is 18:00 in India: with the Indian calendar the half hour left is on Friday itself.
    expect(addWorkingMinutes(from, 30, cal, IST).toISOString()).toBe(ist("2026-10-16T18:30").toISOString());
  });

  it("returns the moment itself, or the next opening, for zero minutes", () => {
    expect(due("2026-10-12T10:00", 0)).toBe(ist("2026-10-12T10:00").toISOString());
    expect(due("2026-10-11T10:00", 0)).toBe(ist("2026-10-12T09:30").toISOString()); // Sunday
  });

  it("refuses nonsense instead of looping", () => {
    expect(() => addWorkingMinutes(ist("2026-10-12T10:00"), -5, cal, IST)).toThrow(/whole number/);
    expect(() => addWorkingMinutes(ist("2026-10-12T10:00"), 1.5, cal, IST)).toThrow(/whole number/);
    expect(() => addWorkingMinutes(ist("2026-10-12T10:00"), 60, cal, "Mars/Olympus")).toThrow();
    const never: WorkingCalendar = {
      ...cal,
      holidays: Array.from({ length: 366 }, (_, i) =>
        new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(5, 10),
      ),
    };
    expect(() => addWorkingMinutes(ist("2026-10-12T10:00"), 60, never, IST)).toThrow(/no working time/);
  });
});

describe("workingCalendarSchema", () => {
  it("accepts the default and a typical edited calendar", () => {
    expect(workingCalendarSchema.parse(DEFAULT_WORKING_CALENDAR)).toEqual(DEFAULT_WORKING_CALENDAR);
    expect(
      workingCalendarSchema.safeParse({ days: [7, 1], start: "10:00", end: "19:00", holidays: ["01-26"] })
        .success,
    ).toBe(true);
    expect(DEFAULT_FIRST_RESPONSE_MINUTES).toBe(120);
  });

  it("rejects an empty or repeated week, a day that ends before it starts, and bad dates", () => {
    const bad = (over: Partial<Record<keyof WorkingCalendar, unknown>>): boolean =>
      !workingCalendarSchema.safeParse({ ...DEFAULT_WORKING_CALENDAR, ...over }).success;
    expect(bad({ days: [] })).toBe(true);
    expect(bad({ days: [1, 1] })).toBe(true);
    expect(bad({ days: [0] })).toBe(true);
    expect(bad({ days: [8] })).toBe(true);
    expect(bad({ start: "18:30", end: "09:30" })).toBe(true);
    expect(bad({ start: "09:30", end: "09:30" })).toBe(true);
    expect(bad({ start: "9:30" })).toBe(true);
    expect(bad({ end: "24:00" })).toBe(true);
    expect(bad({ holidays: ["2026-13-01"] })).toBe(true);
    expect(bad({ holidays: ["26 January"] })).toBe(true);
    expect(bad({ holidays: ["1-26"] })).toBe(true);
    expect(workingCalendarSchema.safeParse({ ...DEFAULT_WORKING_CALENDAR, extra: 1 }).success).toBe(false);
  });

  it("bounds the first-response time", () => {
    expect(firstResponseMinutesSchema.safeParse(120).success).toBe(true);
    for (const v of [0, -1, 1.5, 30 * 24 * 60 + 1, "120"])
      expect(firstResponseMinutesSchema.safeParse(v).success).toBe(false);
  });
});
