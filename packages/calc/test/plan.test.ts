import { describe, expect, it } from "vitest";
import { addWorkingDays, daysBetween, PlanError, planSchedule, type PlanTask } from "../src/index.js";

/** Monday to Saturday, as an interior firm in India works; the 2nd of October is a holiday every year. */
const calendar = { days: [1, 2, 3, 4, 5, 6], holidays: ["10-02"] };
const task = (id: string, durationDays: number, over: Partial<PlanTask> = {}): PlanTask => ({
  id,
  durationDays,
  dependsOn: [],
  ...over,
});
const dates = (tasks: PlanTask[], start = "2026-10-12"): Record<string, [string, string]> =>
  Object.fromEntries(planSchedule({ start, calendar, tasks }).map((t) => [t.id, [t.start, t.end]]));
const refused = (run: () => unknown): PlanError => {
  try {
    run();
  } catch (err) {
    if (err instanceof PlanError) return err;
  }
  throw new Error("was not refused");
};

describe("working days", () => {
  it("skip the days off and the holidays", () => {
    // Saturday the 10th of October 2026 is worked; Sunday is not.
    expect(addWorkingDays("2026-10-10", 1, calendar)).toBe("2026-10-12");
    expect(addWorkingDays("2026-10-11", 0, calendar)).toBe("2026-10-12");
    expect(addWorkingDays("2026-10-12", 0, calendar)).toBe("2026-10-12");
    expect(addWorkingDays("2026-10-12", 6, calendar)).toBe("2026-10-19");
    // Thursday the 1st, then the holiday on the 2nd, Saturday the 3rd.
    expect(addWorkingDays("2026-10-01", 1, calendar)).toBe("2026-10-03");
    expect(
      addWorkingDays("2026-10-01", 1, { days: [1, 2, 3, 4, 5, 6], holidays: ["2026-10-03", "10-02"] }),
    ).toBe("2026-10-05");
    expect(daysBetween("2026-10-12", "2026-10-19")).toBe(7);
    expect(daysBetween("2026-10-19", "2026-10-12")).toBe(-7);
    expect(daysBetween("2026-02-28", "2026-03-01")).toBe(1);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });

  it("refuse what is not a day or a count", () => {
    expect(refused(() => addWorkingDays("2026-02-30", 1, calendar)).code).toBe("invalid_date");
    expect(refused(() => addWorkingDays("12/10/2026", 1, calendar)).code).toBe("invalid_date");
    expect(refused(() => addWorkingDays("2026-10-12", -1, calendar)).code).toBe("invalid_gap");
    expect(refused(() => addWorkingDays("2026-10-12", 1.5, calendar)).code).toBe("invalid_gap");
    expect(refused(() => addWorkingDays("2026-10-12", 1, { days: [], holidays: [] })).code).toBe("no_days");
    expect(refused(() => daysBetween("soon", "2026-10-12")).code).toBe("invalid_date");
  });
});

describe("a schedule", () => {
  it("plans each task after what it depends on, in working days", () => {
    expect(
      dates([
        // Monday the 12th: three days of measuring, to Wednesday.
        task("measure", 3),
        // Design after measuring: Thursday to the next Wednesday (Sunday is off).
        task("design", 6, { dependsOn: [{ id: "measure" }] }),
        // Buying waits two more working days after design: from Saturday the 24th.
        task("buy", 2, { dependsOn: [{ id: "design", gapDays: 2 }] }),
        // The factory needs both design and buying.
        task("factory", 5, { dependsOn: [{ id: "design" }, { id: "buy" }] }),
        // A milestone is reached the day its work finishes.
        task("ready", 0, { dependsOn: [{ id: "factory" }] }),
      ]),
    ).toEqual({
      measure: ["2026-10-12", "2026-10-14"],
      design: ["2026-10-15", "2026-10-21"],
      buy: ["2026-10-24", "2026-10-26"],
      factory: ["2026-10-27", "2026-10-31"],
      ready: ["2026-10-31", "2026-10-31"],
    });
  });

  it("starts on the first working day, and not before a task's own day", () => {
    // The project starts on a Sunday: work starts on Monday.
    expect(dates([task("a", 1)], "2026-10-11")).toEqual({ a: ["2026-10-12", "2026-10-12"] });
    expect(
      dates([
        task("a", 2),
        task("site", 2, { dependsOn: [{ id: "a" }], notBefore: "2026-10-20" }),
        // "Not before" in the past changes nothing.
        task("b", 1, { dependsOn: [{ id: "a" }], notBefore: "2026-10-01" }),
        task("start", 0),
        task("gate", 0, { dependsOn: [{ id: "a", gapDays: 1 }] }),
      ]),
    ).toEqual({
      a: ["2026-10-12", "2026-10-13"],
      site: ["2026-10-20", "2026-10-21"],
      b: ["2026-10-14", "2026-10-14"],
      start: ["2026-10-12", "2026-10-12"],
      gate: ["2026-10-14", "2026-10-14"],
    });
  });

  it("follows what really happened: a task that slips moves what depends on it", () => {
    const tasks = (design: Partial<PlanTask>): PlanTask[] => [
      task("measure", 3, { actualStart: "2026-10-12", actualEnd: "2026-10-14" }),
      task("design", 6, { dependsOn: [{ id: "measure" }], ...design }),
      task("factory", 5, { dependsOn: [{ id: "design" }] }),
      task("other", 2),
    ];
    expect(dates(tasks({})).factory).toEqual(["2026-10-22", "2026-10-27"]);
    // Design started two days late: it is planned from the day it started, and the factory moves with it.
    const late = dates(tasks({ actualStart: "2026-10-17" }));
    expect(late.design).toEqual(["2026-10-17", "2026-10-23"]);
    expect(late.factory).toEqual(["2026-10-24", "2026-10-29"]);
    // It then took longer still, and finished on a Sunday.
    const longer = dates(tasks({ actualStart: "2026-10-17", actualEnd: "2026-11-01" }));
    expect(longer.design).toEqual(["2026-10-17", "2026-11-01"]);
    expect(longer.factory).toEqual(["2026-11-02", "2026-11-06"]);
    // Finishing early pulls what follows forward; what does not depend on it stays.
    const early = dates(tasks({ actualStart: "2026-10-15", actualEnd: "2026-10-17" }));
    expect(early.factory).toEqual(["2026-10-19", "2026-10-23"]);
    expect(early.other).toEqual(["2026-10-12", "2026-10-13"]);
  });

  it("gives the tasks back in the order they came, whatever order they depend in", () => {
    const planned = planSchedule({
      start: "2026-10-12",
      calendar,
      tasks: [
        task("c", 1, { dependsOn: [{ id: "b" }] }),
        task("b", 1, { dependsOn: [{ id: "a" }] }),
        task("a", 1),
      ],
    });
    expect(planned.map((t) => [t.id, t.start])).toEqual([
      ["c", "2026-10-14"],
      ["b", "2026-10-13"],
      ["a", "2026-10-12"],
    ]);
    expect(planSchedule({ start: "2026-10-12", calendar, tasks: [] })).toEqual([]);
  });

  it("refuses a circle, a task that is not there, and figures that are not possible", () => {
    const circle = refused(() =>
      dates([
        task("a", 1, { dependsOn: [{ id: "c" }] }),
        task("b", 1, { dependsOn: [{ id: "a" }] }),
        task("c", 1, { dependsOn: [{ id: "b" }] }),
      ]),
    );
    expect(circle.code).toBe("cycle");
    expect(refused(() => dates([task("a", 1, { dependsOn: [{ id: "a" }] })])).code).toBe("unknown_task");
    expect(refused(() => dates([task("a", 1, { dependsOn: [{ id: "x" }] })]))).toMatchObject({
      code: "unknown_task",
      taskId: "a",
    });
    expect(refused(() => dates([task("a", -1)])).code).toBe("invalid_duration");
    expect(refused(() => dates([task("a", 1.5)])).code).toBe("invalid_duration");
    expect(
      refused(() => dates([task("a", 1), task("b", 1, { dependsOn: [{ id: "a", gapDays: -1 }] })])).code,
    ).toBe("invalid_gap");
    expect(refused(() => dates([task("a", 1, { notBefore: "2026-13-01" })]))).toMatchObject({
      code: "invalid_date",
      taskId: "a",
    });
    expect(refused(() => dates([task("a", 1)], "today")).code).toBe("invalid_date");
    expect(
      refused(() => planSchedule({ start: "2026-10-12", calendar: { days: [8], holidays: [] }, tasks: [] }))
        .code,
    ).toBe("no_days");
  });
});
