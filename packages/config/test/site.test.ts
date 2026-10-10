import { describe, expect, it } from "vitest";
import { attendanceSchema, siteDaySchema, siteLogSchema } from "../src/index.js";

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown): boolean =>
  schema.safeParse(value).success;

describe("a day's site log", () => {
  it("says what was done, and may say what stood in the way and what comes next", () => {
    expect(siteLogSchema.parse({ workDone: " Carcass fixed ", problems: " ", planNext: "Shutters" })).toEqual(
      {
        workDone: "Carcass fixed",
        problems: null,
        planNext: "Shutters",
      },
    );
    expect(siteLogSchema.parse({ workDone: "Carcass fixed" })).toEqual({ workDone: "Carcass fixed" });
    for (const bad of [
      {},
      { workDone: " " },
      { workDone: "x".repeat(4001) },
      { workDone: "Work", problems: "x".repeat(2001) },
      { workDone: "Work", weather: "rain" },
    ])
      expect(ok(siteLogSchema, bad), JSON.stringify(bad).slice(0, 80)).toBe(false);
  });

  it("is addressed by a day of the calendar", () => {
    expect(ok(siteDaySchema, "2026-10-10")).toBe(true);
    expect(ok(siteDaySchema, "2026-02-30")).toBe(false);
    expect(ok(siteDaySchema, "10/10/2026")).toBe(false);
    expect(ok(siteDaySchema, "yesterday")).toBe(false);
  });
});

describe("a day's attendance", () => {
  const worker = { name: "Murugan", status: "present" };

  it("lists each worker once, with a mark, and may note a trade, a daily rate and a remark", () => {
    expect(attendanceSchema.parse({ workers: [] })).toEqual({ workers: [] });
    expect(
      attendanceSchema.parse({
        workers: [
          { name: " Murugan ", trade: "Carpenter", status: "present", dailyRate: "850", note: " " },
          { name: "Selvi", trade: "", status: "half_day", dailyRate: "450.50" },
          { name: "Ravi", status: "absent", note: "Fever" },
        ],
      }).workers,
    ).toEqual([
      { name: "Murugan", trade: "Carpenter", status: "present", dailyRate: "850", note: null },
      { name: "Selvi", trade: null, status: "half_day", dailyRate: "450.50" },
      { name: "Ravi", status: "absent", note: "Fever" },
    ]);
    for (const bad of [
      {},
      { workers: [{ ...worker, name: " " }] },
      { workers: [{ ...worker, status: "late" }] },
      { workers: [{ name: "Murugan" }] },
      { workers: [worker, { ...worker, name: "MURUGAN" }] },
      { workers: [{ ...worker, dailyRate: "a lot" }] },
      { workers: [{ ...worker, dailyRate: "-5" }] },
      { workers: [{ ...worker, dailyRate: "850.1234" }] },
      { workers: [{ ...worker, hours: 8 }] },
      { workers: Array.from({ length: 201 }, (_, i) => ({ ...worker, name: `Worker ${String(i)}` })) },
    ])
      expect(ok(attendanceSchema, bad), JSON.stringify(bad).slice(0, 100)).toBe(false);
  });
});
