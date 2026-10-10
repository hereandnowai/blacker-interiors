/**
 * A project's schedule as the API returns it (`GET /projects/:id/schedule`). Every date was worked out by the
 * engine on the server; nothing is planned here.
 */
export interface ScheduleTask {
  id: string;
  name: string;
  durationDays: number;
  milestone: boolean;
  notBefore: string | null;
  start: string;
  end: string;
  baselineStart: string | null;
  baselineEnd: string | null;
  /** Calendar days the task now ends after its baseline; null without one. */
  slipDays: number | null;
  actualStart: string | null;
  actualEnd: string | null;
  state: "not_started" | "in_progress" | "done";
  late: boolean;
  dependsOn: { taskId: string; name: string; gapDays: number }[];
  payment: { contractId: string; contractNumber: string; line: number; label: string } | null;
  notes: string | null;
}

export interface Schedule {
  project: { id: string; name: string };
  startOn: string | null;
  baselinedAt: string | null;
  today: string;
  timezone: string;
  workingDays: number[];
  end: string | null;
  baselineEnd: string | null;
  slipDays: number | null;
  tasks: ScheduleTask[];
  actions: ("plan" | "progress" | "baseline" | "template")[];
}

export interface ScheduleTemplates {
  /** `id` is "starter" for the one that comes with the program; its name is then null. */
  items: { id: string; name: string | null; tasks: number }[];
}

export interface ScheduleOptions {
  contracts: {
    id: string;
    number: string;
    title: string | null;
    lines: { index: number; label: string; percent: string }[];
  }[];
}

/** How many tasks a task's form lets it wait for, at least. */
export const SCHEDULE_DEPENDENCY_SLOTS = 3;
