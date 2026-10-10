import { z } from "zod";

/**
 * Work on site (PRD M13, Phase 5 S8). Pure data and validation shared by the database module, the API and the
 * web app. The lists must match the CHECK constraints of the site tables.
 */
export const ATTENDANCE_STATUSES = ["present", "half_day", "absent"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** How many photos one day's log carries, and how many workers one day's sheet lists. */
export const SITE_PHOTOS_MAX = 20;
export const ATTENDANCE_WORKERS_MAX = 200;

const text = (max: number) => z.string().trim().min(1).max(max);
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();

/** A day of a project's site log, as it is addressed: `YYYY-MM-DD`. */
export const siteDaySchema = z.iso.date();

/** What was done on site that day, what stood in the way, and what is planned for the next day. */
export const siteLogSchema = z
  .object({
    workDone: text(4000),
    problems: clearable(text(2000)),
    planNext: clearable(text(2000)),
  })
  .strict();
export type SiteLogInput = z.infer<typeof siteLogSchema>;

/**
 * Who worked on a day: the whole sheet, replaced as one (P5-Q12). A worker is listed once; the daily rate is in
 * the workspace's currency, in major units, and is only noted.
 */
export const attendanceSchema = z
  .object({
    workers: z
      .array(
        z
          .object({
            name: text(120),
            trade: clearable(text(60)),
            status: z.enum(ATTENDANCE_STATUSES),
            dailyRate: clearable(
              z
                .string()
                .trim()
                .regex(/^\d{1,9}(\.\d{1,3})?$/),
            ),
            note: clearable(text(300)),
          })
          .strict(),
      )
      .max(ATTENDANCE_WORKERS_MAX)
      .refine((workers) => new Set(workers.map((w) => w.name.toLowerCase())).size === workers.length, {
        message: "A worker is listed once",
      }),
  })
  .strict();
export type AttendanceInput = z.infer<typeof attendanceSchema>;
