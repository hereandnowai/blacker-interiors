import { describe, expect, it } from "vitest";
import {
  saveScheduleTemplateSchema,
  scheduleFromTemplateSchema,
  scheduleStartSchema,
  scheduleTaskSchema,
  scheduleTemplateTasksSchema,
  STARTER_SCHEDULE_TEMPLATE,
  taskProgressSchema,
} from "../src/index.js";

const TASK = "9e8d7c6b-5a4f-4e3d-9c2b-1a0f9e8d7c6b";
const OTHER = "7a1d4c2e-5b6f-4d3a-8c9e-1f2a3b4c5d6e";
const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown): boolean =>
  schema.safeParse(value).success;

describe("a task of the schedule", () => {
  it("has a name and working days, and may wait for other tasks and name a payment", () => {
    expect(scheduleTaskSchema.parse({ name: " Measure ", durationDays: 3 })).toEqual({
      name: "Measure",
      durationDays: 3,
      dependsOn: [],
    });
    expect(
      scheduleTaskSchema.parse({
        name: "Handover",
        durationDays: 0,
        notBefore: "2026-11-20",
        dependsOn: [{ taskId: TASK }, { taskId: OTHER, gapDays: 2 }],
        notes: " ",
        contractId: OTHER,
        paymentLine: 2,
      }),
    ).toMatchObject({
      dependsOn: [
        { taskId: TASK, gapDays: 0 },
        { taskId: OTHER, gapDays: 2 },
      ],
      notes: null,
      paymentLine: 2,
    });
    const task = { name: "Measure", durationDays: 3 };
    for (const bad of [
      {},
      { ...task, name: " " },
      { ...task, durationDays: -1 },
      { ...task, durationDays: 1.5 },
      { ...task, durationDays: 3651 },
      { ...task, notBefore: "soon" },
      { ...task, dependsOn: [{ taskId: "x" }] },
      { ...task, dependsOn: [{ taskId: TASK }, { taskId: TASK }] },
      { ...task, dependsOn: [{ taskId: TASK, gapDays: 366 }] },
      {
        ...task,
        dependsOn: Array.from({ length: 11 }, (_, i) => ({
          taskId: `${TASK.slice(0, -2)}${String(10 + i)}`,
        })),
      },
      // A payment line and its contract come together.
      { ...task, contractId: OTHER },
      { ...task, paymentLine: 1 },
      { ...task, more: true },
    ])
      expect(ok(scheduleTaskSchema, bad), JSON.stringify(bad).slice(0, 120)).toBe(false);
  });

  it("really starts before it finishes, on days of the calendar", () => {
    expect(ok(taskProgressSchema, { actualStart: null, actualEnd: null })).toBe(true);
    expect(ok(taskProgressSchema, { actualStart: "2026-09-12", actualEnd: null })).toBe(true);
    expect(ok(taskProgressSchema, { actualStart: "2026-09-12", actualEnd: "2026-09-12" })).toBe(true);
    for (const bad of [
      {},
      { actualStart: "2026-09-12" },
      { actualStart: null, actualEnd: "2026-09-12" },
      { actualStart: "2026-09-12", actualEnd: "2026-09-11" },
      { actualStart: "soon", actualEnd: null },
    ])
      expect(ok(taskProgressSchema, bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("the schedule's first day and its templates", () => {
  it("take a day of the calendar and a name", () => {
    expect(ok(scheduleStartSchema, { startOn: "2026-09-07" })).toBe(true);
    expect(ok(scheduleStartSchema, { startOn: "07/09/2026" })).toBe(false);
    expect(ok(scheduleStartSchema, {})).toBe(false);
    expect(saveScheduleTemplateSchema.parse({ name: " Bedroom job " })).toEqual({ name: "Bedroom job" });
    expect(ok(saveScheduleTemplateSchema, { name: " " })).toBe(false);
    expect(
      ok(scheduleFromTemplateSchema, { templateId: "starter", startOn: "2026-09-07", locale: "ta" }),
    ).toBe(true);
    expect(ok(scheduleFromTemplateSchema, { templateId: TASK, startOn: "2026-09-07" })).toBe(true);
    expect(ok(scheduleFromTemplateSchema, { templateId: "mine", startOn: "2026-09-07" })).toBe(false);
    expect(ok(scheduleFromTemplateSchema, { templateId: "starter" })).toBe(false);
    expect(
      ok(scheduleFromTemplateSchema, { templateId: "starter", startOn: "2026-09-07", locale: "fr" }),
    ).toBe(false);
  });

  it("let a template's task wait only for tasks before it, so that there is no circle", () => {
    const tasks = [
      { name: "Measure", durationDays: 2 },
      { name: "Design", durationDays: 6, dependsOn: [{ index: 0 }] },
    ];
    expect(scheduleTemplateTasksSchema.parse(tasks)).toEqual([
      { name: "Measure", durationDays: 2, dependsOn: [] },
      { name: "Design", durationDays: 6, dependsOn: [{ index: 0, gapDays: 0 }] },
    ]);
    expect(ok(scheduleTemplateTasksSchema, [])).toBe(false);
    expect(
      ok(scheduleTemplateTasksSchema, [{ name: "Measure", durationDays: 2, dependsOn: [{ index: 0 }] }]),
    ).toBe(false);
    expect(
      ok(scheduleTemplateTasksSchema, [
        { name: "Measure", durationDays: 2, dependsOn: [{ index: 1 }] },
        { name: "Design", durationDays: 6 },
      ]),
    ).toBe(false);
    expect(
      ok(
        scheduleTemplateTasksSchema,
        Array.from({ length: 101 }, () => tasks[0]),
      ),
    ).toBe(false);
  });

  it("come with a starter that is a template like any other", () => {
    const starter = STARTER_SCHEDULE_TEMPLATE.map((task) => ({
      name: task.key,
      durationDays: task.durationDays,
      dependsOn: task.dependsOn,
    }));
    expect(ok(scheduleTemplateTasksSchema, starter)).toBe(true);
    expect(new Set(STARTER_SCHEDULE_TEMPLATE.map((task) => task.key)).size).toBe(starter.length);
    expect(starter.at(-1)).toMatchObject({ name: "handover", durationDays: 0 });
  });
});
