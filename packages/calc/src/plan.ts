/**
 * A project's schedule (PRD M13: "Gantt schedule with dependencies and templates, baseline vs actual"; Phase 5
 * S7; P5-Q10). Plain rules on whole days, no clock and no database:
 *
 * - A task takes a number of working days. One of no days is a milestone: a day something is reached.
 * - A task starts on the first working day after every task it depends on has finished, plus a gap in working
 *   days if one is given; never before the project's start, nor before its own "not before" day.
 * - What really happened wins over the plan: a task that has started is planned from the day it started, and
 *   one that has finished ends on the day it finished. What depends on it moves with it.
 */
export class PlanError extends Error {
  constructor(
    readonly code: "invalid_date" | "invalid_duration" | "invalid_gap" | "unknown_task" | "cycle" | "no_days",
    /** The task the problem is with, when it is with one. */
    readonly taskId: string | null,
    message: string,
  ) {
    super(message);
  }
}

export interface PlanCalendar {
  /** ISO weekdays that are worked: 1 is Monday, 7 is Sunday. */
  days: readonly number[];
  /** Dates nobody works: `YYYY-MM-DD` for one day, `MM-DD` for the same day every year. */
  holidays: readonly string[];
}

export interface PlanTask {
  id: string;
  /** Working days; 0 for a milestone. */
  durationDays: number;
  /** `YYYY-MM-DD`: the task is not planned before this day. */
  notBefore?: string | null;
  /** The days it really started and finished, once it has. */
  actualStart?: string | null;
  actualEnd?: string | null;
  dependsOn: readonly { id: string; gapDays?: number }[];
}

export interface PlannedTask {
  id: string;
  /** `YYYY-MM-DD`. A milestone starts and ends on the same day. */
  start: string;
  end: string;
}

const DAY = 86_400_000;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function toDay(date: string, taskId: string | null): number {
  const at = DATE.test(date) ? Date.parse(`${date}T00:00:00Z`) : Number.NaN;
  // A day that does not exist (the 31st of a month with 30) parses to another date or to nothing.
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date)
    throw new PlanError("invalid_date", taskId, "A day is written YYYY-MM-DD and is a day of the calendar");
  return at / DAY;
}
const fromDay = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);

function worked(day: number, calendar: PlanCalendar): boolean {
  const date = new Date(day * DAY);
  const weekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
  if (!calendar.days.includes(weekday)) return false;
  const iso = date.toISOString().slice(0, 10);
  return !calendar.holidays.some((h) => h === iso || h === iso.slice(5));
}

function checked(calendar: PlanCalendar): PlanCalendar {
  if (!calendar.days.some((d) => Number.isInteger(d) && d >= 1 && d <= 7))
    throw new PlanError("no_days", null, "No day of the week is worked");
  return calendar;
}

/** The day itself when it is worked, else the next one that is. */
function onOrAfter(day: number, calendar: PlanCalendar): number {
  let at = day;
  // A year of days off in a row does not happen; this only keeps a wrong calendar from running for ever.
  for (let i = 0; i < 800 && !worked(at, calendar); i += 1) at += 1;
  return at;
}

/** The working day `count` working days after a day: the first one after it for 1; the day itself, or the next one that is worked, for 0. */
function after(day: number, count: number, calendar: PlanCalendar): number {
  let at = count === 0 ? onOrAfter(day, calendar) : day;
  for (let left = count; left > 0; left -= 1) at = onOrAfter(at + 1, calendar);
  return at;
}

/**
 * The day a number of working days after a date: 1 is the next working day; 0 is the date itself, or the next
 * working day when it is not worked.
 */
export function addWorkingDays(date: string, count: number, calendar: PlanCalendar): string {
  if (!Number.isInteger(count) || count < 0 || count > 10_000)
    throw new PlanError("invalid_gap", null, "Working days are a whole number");
  return fromDay(after(toDay(date, null), count, checked(calendar)));
}

/** Calendar days from one date to another: more than nothing when the second is later. */
export function daysBetween(from: string, to: string): number {
  return toDay(to, null) - toDay(from, null);
}

/**
 * Plans every task. Returns the tasks in the order they were given, each with its first and last day. Throws
 * `PlanError`: `cycle` when tasks depend on each other in a circle, `unknown_task` for a dependency that is not
 * among the tasks.
 */
export function planSchedule(input: {
  /** The project's first day, `YYYY-MM-DD`. */
  start: string;
  calendar: PlanCalendar;
  tasks: readonly PlanTask[];
}): PlannedTask[] {
  const calendar = checked(input.calendar);
  const first = toDay(input.start, null);
  const byId = new Map(input.tasks.map((task) => [task.id, task]));
  for (const task of input.tasks) {
    if (!Number.isInteger(task.durationDays) || task.durationDays < 0 || task.durationDays > 3650)
      throw new PlanError("invalid_duration", task.id, "A task takes a whole number of working days");
    for (const dep of task.dependsOn) {
      if (!byId.has(dep.id) || dep.id === task.id)
        throw new PlanError("unknown_task", task.id, "A task depends on a task that is not there");
      const gap = dep.gapDays ?? 0;
      if (!Number.isInteger(gap) || gap < 0 || gap > 365)
        throw new PlanError("invalid_gap", task.id, "A gap is a whole number of working days");
    }
  }
  const done = new Map<string, { start: number; end: number }>();
  const visiting = new Set<string>();
  const plan = (task: PlanTask): { start: number; end: number } => {
    const known = done.get(task.id);
    if (known) return known;
    if (visiting.has(task.id))
      throw new PlanError("cycle", task.id, "Tasks depend on each other in a circle");
    visiting.add(task.id);
    const milestone = task.durationDays === 0;
    let earliest = first;
    if (task.notBefore) earliest = Math.max(earliest, toDay(task.notBefore, task.id));
    for (const dep of task.dependsOn) {
      const waitedFor = byId.get(dep.id);
      if (!waitedFor) continue; // checked above
      const before = plan(waitedFor);
      // Work starts the working day after what it waits for has finished; a milestone is reached that same day.
      earliest = Math.max(earliest, after(before.end, (dep.gapDays ?? 0) + (milestone ? 0 : 1), calendar));
    }
    // What really happened is kept as it happened, also on a day that is not usually worked.
    const start = task.actualStart ? toDay(task.actualStart, task.id) : onOrAfter(earliest, calendar);
    const end = task.actualEnd
      ? Math.max(toDay(task.actualEnd, task.id), start)
      : milestone
        ? start
        : after(start, task.durationDays - 1, calendar);
    visiting.delete(task.id);
    const planned = { start, end };
    done.set(task.id, planned);
    return planned;
  };
  return input.tasks.map((task) => {
    const planned = plan(task);
    return { id: task.id, start: fromDay(planned.start), end: fromDay(planned.end) };
  });
}
