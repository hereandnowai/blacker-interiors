import { z } from "zod";

/**
 * The project schedule (PRD M13, Phase 5 S7). Pure data and validation shared by the database module, the API
 * and the web app.
 */
export const SCHEDULE_TASKS_MAX = 300;
export const SCHEDULE_DEPENDENCIES_MAX = 10;
export const SCHEDULE_TEMPLATE_TASKS_MAX = 100;

const text = (max: number) => z.string().trim().min(1).max(max);
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();
/** Working days: none for a milestone. */
const duration = z.number().int().min(0).max(3650);
const gap = z.number().int().min(0).max(365);

/** The project's first day. */
export const scheduleStartSchema = z.object({ startOn: z.iso.date() }).strict();

/**
 * A task as it is written: what it is, how many working days it takes, the tasks it waits for (each with a gap
 * in working days), a day it must not start before, and the payment of a contract that falls due when it is
 * finished.
 */
export const scheduleTaskSchema = z
  .object({
    name: text(200),
    durationDays: duration,
    notBefore: z.iso.date().nullable().optional(),
    dependsOn: z
      .array(z.object({ taskId: z.uuid(), gapDays: gap.default(0) }).strict())
      .max(SCHEDULE_DEPENDENCIES_MAX)
      .refine((deps) => new Set(deps.map((d) => d.taskId)).size === deps.length, {
        message: "A task is waited for once",
      })
      .default([]),
    notes: clearable(text(1000)),
    contractId: z.uuid().nullable().optional(),
    paymentLine: z.number().int().min(0).max(99).nullable().optional(),
  })
  .strict()
  .refine((b) => (b.contractId == null) === (b.paymentLine == null), {
    message: "A payment line belongs to a contract, and a contract is named for its payment line",
    path: ["paymentLine"],
  });
export type ScheduleTaskInput = z.infer<typeof scheduleTaskSchema>;

/** What really happened to a task: the day it started and the day it finished, or neither yet. */
export const taskProgressSchema = z
  .object({ actualStart: z.iso.date().nullable(), actualEnd: z.iso.date().nullable() })
  .strict()
  .refine((b) => b.actualEnd === null || b.actualStart !== null, {
    message: "A task that has finished has started",
    path: ["actualStart"],
  })
  .refine((b) => b.actualEnd === null || b.actualStart === null || b.actualEnd >= b.actualStart, {
    message: "A task finishes on or after the day it started",
    path: ["actualEnd"],
  });
export type TaskProgressInput = z.infer<typeof taskProgressSchema>;

/** One task of a template. It waits only for tasks before it in the list, so a template has no circles. */
const templateTask = z
  .object({
    name: text(200),
    durationDays: duration,
    dependsOn: z
      .array(z.object({ index: z.number().int().min(0), gapDays: gap.default(0) }).strict())
      .max(SCHEDULE_DEPENDENCIES_MAX)
      .default([]),
  })
  .strict();
export const scheduleTemplateTasksSchema = z
  .array(templateTask)
  .min(1)
  .max(SCHEDULE_TEMPLATE_TASKS_MAX)
  .refine((tasks) => tasks.every((task, at) => task.dependsOn.every((dep) => dep.index < at)), {
    message: "A task of a template waits only for tasks before it",
  });
export type ScheduleTemplateTask = z.infer<typeof templateTask>;

/** A template saved from a project's schedule: only its name is typed. */
export const saveScheduleTemplateSchema = z.object({ name: text(120) }).strict();

/** Starts a project's schedule from a template: one of the workspace's own by its id, or the starter. */
export const scheduleFromTemplateSchema = z
  .object({
    templateId: z.union([z.uuid(), z.literal("starter")]),
    startOn: z.iso.date(),
    /** The language the starter's task names are written in; the workspace's own unless given. */
    locale: z.enum(["en", "ta", "hi", "ar"]).optional(),
  })
  .strict();

/**
 * The schedule a workspace can start from before it has templates of its own (P5-Q27): an interior fit-out from
 * measuring to handover. The names are translation keys under `schedule.starter`.
 */
export const STARTER_SCHEDULE_TEMPLATE: readonly (Omit<ScheduleTemplateTask, "name"> & { key: string })[] = [
  { key: "measure", durationDays: 2, dependsOn: [] },
  { key: "design", durationDays: 6, dependsOn: [{ index: 0, gapDays: 0 }] },
  { key: "materials", durationDays: 7, dependsOn: [{ index: 1, gapDays: 0 }] },
  { key: "site_work", durationDays: 8, dependsOn: [{ index: 1, gapDays: 0 }] },
  { key: "production", durationDays: 15, dependsOn: [{ index: 2, gapDays: 0 }] },
  { key: "dispatch", durationDays: 0, dependsOn: [{ index: 4, gapDays: 0 }] },
  {
    key: "installation",
    durationDays: 10,
    dependsOn: [
      { index: 3, gapDays: 0 },
      { index: 5, gapDays: 0 },
    ],
  },
  { key: "finishing", durationDays: 4, dependsOn: [{ index: 6, gapDays: 0 }] },
  { key: "handover", durationDays: 0, dependsOn: [{ index: 7, gapDays: 0 }] },
];
