import { z } from "zod";
import { wallClockAsUtc, zonedToUtc } from "./zoned-time.js";

/**
 * A workspace's working calendar (PRD 2: tenant settings) and time counted in working hours only, used for the
 * first-response timer on a lead (PRD M1 "SLA timers"). Pure: no clock, no database. Times are on the workspace's clock.
 */
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A date nobody works: `YYYY-MM-DD` for one day, or `MM-DD` for the same day every year. */
const HOLIDAY = /^(\d{4}-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const workingCalendarSchema = z
  .object({
    /** ISO weekdays that are worked: 1 is Monday, 7 is Sunday. */
    days: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .refine((d) => new Set(d).size === d.length, { message: "A weekday is listed twice" }),
    /** Start and end of the working day, `HH:mm`. */
    start: z.string().regex(CLOCK),
    end: z.string().regex(CLOCK),
    holidays: z.array(z.string().regex(HOLIDAY)).max(400),
  })
  .strict()
  .refine((c) => c.start < c.end, { message: "The working day must end after it starts", path: ["end"] });

export type WorkingCalendar = z.infer<typeof workingCalendarSchema>;

/** Used until a workspace sets its own: Monday to Saturday (P1-Q7, Q25), 09:30 to 18:30, no holidays. */
export const DEFAULT_WORKING_CALENDAR: WorkingCalendar = {
  days: [1, 2, 3, 4, 5, 6],
  start: "09:30",
  end: "18:30",
  holidays: [],
};

/** A new lead should hear from the firm within this many working minutes (P1-Q7: two working hours). */
export const DEFAULT_FIRST_RESPONSE_MINUTES = 120;
export const firstResponseMinutesSchema = z
  .number()
  .int()
  .min(1)
  .max(30 * 24 * 60);

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/** Whether anyone works on this date (`dayStart` is midnight of the date, held as if it were UTC). */
function isWorkingDay(dayStart: number, calendar: WorkingCalendar): boolean {
  const date = new Date(dayStart);
  const weekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
  if (!calendar.days.includes(weekday)) return false;
  const iso = date.toISOString().slice(0, 10);
  return !calendar.holidays.some((h) => h === iso || h === iso.slice(5));
}

/**
 * The instant `minutes` of working time after `from`. Time outside working hours, on days off and on holidays does not
 * count: with a 09:30 to 18:30 day, two hours after 17:30 on Saturday is 10:30 on Monday. On a day when the clocks
 * change the result can be an hour out, which no launch market has (India and the UAE keep one offset all year).
 */
export function addWorkingMinutes(
  from: Date,
  minutes: number,
  calendar: WorkingCalendar,
  timeZone: string,
): Date {
  if (!Number.isInteger(minutes) || minutes < 0) throw new Error("Working minutes must be a whole number");
  const opens = minutesOf(calendar.start) * MINUTE;
  const closes = minutesOf(calendar.end) * MINUTE;
  // Everything below is on the workspace's wall clock, held as if it were UTC.
  const start = wallClockAsUtc(from, timeZone);
  let remaining = minutes * MINUTE;
  let day = Math.floor(start / DAY) * DAY;
  for (let i = 0; i < 3_700; i += 1, day += DAY) {
    if (!isWorkingDay(day, calendar)) continue;
    const begin = Math.max(start, day + opens);
    const available = day + closes - begin;
    if (available <= 0) continue;
    if (remaining <= available) {
      const local = new Date(begin + remaining).toISOString().slice(0, 19);
      const at = zonedToUtc(local, timeZone);
      if (!at) throw new Error(`Unknown time zone: ${timeZone}`);
      // Inside working hours nothing was skipped, so the answer keeps the seconds and milliseconds of `from`.
      return begin === start ? new Date(from.getTime() + remaining) : at;
    }
    remaining -= available;
  }
  throw new Error("The working calendar has no working time in the next ten years");
}
