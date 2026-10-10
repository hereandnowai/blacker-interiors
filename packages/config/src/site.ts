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

/** A snag is put right before handover; an issue stands in the way of the work. */
export const SITE_ITEM_KINDS = ["snag", "issue"] as const;
export type SiteItemKind = (typeof SITE_ITEM_KINDS)[number];
/** Open; fixed by whoever is on site (a snag only); closed by whoever inspects. */
export const SITE_ITEM_STATUSES = ["open", "fixed", "closed"] as const;
export type SiteItemStatus = (typeof SITE_ITEM_STATUSES)[number];
export const SITE_ITEM_PRIORITIES = ["low", "normal", "high"] as const;
export type SiteItemPriority = (typeof SITE_ITEM_PRIORITIES)[number];
/** How many photos a snag or an issue carries. */
export const SITE_ITEM_PHOTOS_MAX = 10;

const itemFields = {
  title: text(200),
  details: clearable(text(2000)),
  /** The room or place, in words. */
  location: clearable(text(120)),
  priority: z.enum(SITE_ITEM_PRIORITIES).default("normal"),
  /** Who is to deal with it, in words: a person or a trade. */
  assignedTo: clearable(text(120)),
  dueOn: z.iso.date().nullable().optional(),
};

/**
 * A snag or an issue as it is raised. The sender may choose its id: raising the same one again then changes
 * nothing, which is what a phone that was without a signal relies on.
 */
export const raiseSiteItemSchema = z
  .object({ id: z.uuid().optional(), kind: z.enum(SITE_ITEM_KINDS), ...itemFields })
  .strict();
export type RaiseSiteItemInput = z.infer<typeof raiseSiteItemSchema>;

/** A snag or an issue as it is changed while it is not closed. Its kind stays. */
export const siteItemSchema = z.object(itemFields).strict();
export type SiteItemInput = z.infer<typeof siteItemSchema>;

/** What was done about it, when it is fixed or closed; and why, when it is opened again. */
export const siteItemNoteSchema = z.object({ note: clearable(text(1000)) }).strict();
export const reopenSiteItemSchema = z.object({ reason: text(1000) }).strict();

/** What was found at a point of an inspection: it is as it should be, it is not, or it does not apply here. */
export const INSPECTION_RESULTS = ["pass", "fail", "na"] as const;
export type InspectionResult = (typeof INSPECTION_RESULTS)[number];
export const INSPECTION_STATUSES = ["open", "done"] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];
export const INSPECTION_POINTS_MAX = 100;

/** The points of a checklist, in order. */
export const inspectionPointsSchema = z.array(text(300)).min(1).max(INSPECTION_POINTS_MAX);

/** A checklist to inspect by, kept by the workspace. */
export const inspectionTemplateSchema = z
  .object({ name: text(120), points: inspectionPointsSchema })
  .strict();
export type InspectionTemplateInput = z.infer<typeof inspectionTemplateSchema>;

/**
 * An inspection as it is started: from one of the workspace's checklists by its id, or from the starter that
 * comes with the program. The sender may choose its id, so that starting it twice starts one.
 */
export const startInspectionSchema = z
  .object({
    id: z.uuid().optional(),
    templateId: z.union([z.uuid(), z.literal("starter")]),
    inspectedOn: z.iso.date().optional(),
    /** The language the starter's points are written in; the workspace's own unless given. */
    locale: z.enum(["en", "ta", "hi", "ar"]).optional(),
  })
  .strict();
export type StartInspectionInput = z.infer<typeof startInspectionSchema>;

/** What was found at some points, and what is noted about the inspection as a whole. A point is listed once. */
export const inspectionAnswersSchema = z
  .object({
    notes: clearable(text(2000)),
    points: z
      .array(
        z
          .object({
            id: z.uuid(),
            /** Null takes the finding away again. */
            result: z.enum(INSPECTION_RESULTS).nullable(),
            note: clearable(text(1000)),
          })
          .strict(),
      )
      .max(INSPECTION_POINTS_MAX)
      .refine((points) => new Set(points.map((p) => p.id)).size === points.length, {
        message: "A point is answered once",
      }),
  })
  .strict();
export type InspectionAnswersInput = z.infer<typeof inspectionAnswersSchema>;

/**
 * The checklist a workspace can inspect by before it has its own (P5-Q18): what is looked at before a handover.
 * The points are translation keys under `inspections.starter`.
 */
export const STARTER_INSPECTION_POINTS = [
  "doors_align",
  "drawers_run",
  "hardware_fixed",
  "edges_banded",
  "surfaces_clean",
  "lights_work",
  "sockets_work",
  "paint_even",
  "site_clean",
  "keys_manuals",
] as const;

/** Who asks for a change: the client, the site, or the design. */
export const CHANGE_REQUEST_SOURCES = ["client", "site", "design"] as const;
export type ChangeRequestSource = (typeof CHANGE_REQUEST_SOURCES)[number];
/** Open; turned into a change order; or declined. */
export const CHANGE_REQUEST_STATUSES = ["open", "converted", "declined"] as const;
export type ChangeRequestStatus = (typeof CHANGE_REQUEST_STATUSES)[number];

/**
 * A change the client or the site asks for, as anyone on the project writes it down (P5-Q17). The sender may
 * choose its id, so that writing it down twice gives one.
 */
export const changeRequestSchema = z
  .object({
    id: z.uuid().optional(),
    title: text(200),
    details: clearable(text(2000)),
    askedBy: z.enum(CHANGE_REQUEST_SOURCES).default("client"),
  })
  .strict();
export type ChangeRequestInput = z.infer<typeof changeRequestSchema>;

/** Why a change request is not taken up. */
export const declineChangeRequestSchema = z.object({ reason: text(1000) }).strict();

export const SITE_VISIT_STATUSES = ["planned", "done", "cancelled"] as const;
export type SiteVisitStatus = (typeof SITE_VISIT_STATUSES)[number];

/** A visit to the site as staff enter it (P5-Q15): the day, the time if it is known, who comes and what for. */
export const siteVisitSchema = z
  .object({
    id: z.uuid().optional(),
    visitOn: z.iso.date(),
    /** `HH:mm` on the workspace's clock. */
    visitTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .optional(),
    visitors: text(200),
    purpose: text(500),
  })
  .strict();
export type SiteVisitInput = z.infer<typeof siteVisitSchema>;

/** What came of a visit, and why one was called off. */
export const siteVisitOutcomeSchema = z.object({ outcome: text(2000) }).strict();

/** What is said at handover: the day, the warranty, and anything else to note (P5-Q16). */
export const handoverSchema = z
  .object({
    handedOverOn: z.iso.date().nullable().optional(),
    warrantyNotes: clearable(text(4000)),
    notes: clearable(text(4000)),
  })
  .strict();
export type HandoverInput = z.infer<typeof handoverSchema>;
