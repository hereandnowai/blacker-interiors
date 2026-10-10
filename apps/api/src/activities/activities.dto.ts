import { ACTIVITY_KINDS, ACTIVITY_KINDS_WITH_PLACE, type ActivityKind } from "@designos/config";
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
/** Optional field that can be cleared: omitted leaves it alone on update, `null` or an empty string clears it. */
const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable()).optional();
const instant = z.iso.datetime({ offset: true });

const place = {
  locationText: clearable(text(300)),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
};

export const hasPlace = (kind: ActivityKind): boolean =>
  (ACTIVITY_KINDS_WITH_PLACE as readonly string[]).includes(kind);

/**
 * Logs something that happened (`doneAt`, default now) or plans a follow-up (`dueAt`). A note is only ever logged and
 * needs text. A place belongs to a site visit or a meeting; coordinates come as a pair.
 */
export const createActivityBody = z
  .object({
    kind: z.enum(ACTIVITY_KINDS),
    summary: clearable(text(5000)),
    dueAt: instant.optional(),
    doneAt: instant.optional(),
    /** Who has to do the follow-up; defaults to the caller. Someone else needs `leads.assign`. */
    assigneeUserId: z.uuid().optional(),
    ...place,
  })
  .strict()
  .superRefine((b, ctx) => {
    const issue = (path: string, message: string): void => {
      ctx.addIssue({ code: "custom", path: [path], message });
    };
    if (b.dueAt && b.doneAt) issue("doneAt", "Give either a due time or the time it happened, not both");
    if (b.kind === "note" && b.dueAt) issue("dueAt", "A note cannot be planned");
    if (b.kind === "note" && !b.summary) issue("summary", "A note needs text");
    if (b.assigneeUserId && !b.dueAt) issue("assigneeUserId", "Only a follow-up has an assignee");
    if ((b.latitude == null) !== (b.longitude == null)) issue("latitude", "Give both coordinates or neither");
    if (!hasPlace(b.kind) && (b.locationText != null || b.latitude != null))
      issue("locationText", "Only a site visit or a meeting has a place");
  });

export const updateActivityBody = z
  .object({
    summary: clearable(text(5000)),
    /** Reschedules a follow-up that is still to do. */
    dueAt: instant.optional(),
    assigneeUserId: z.uuid().optional(),
    ...place,
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change" })
  .refine((b) => (b.latitude == null) === (b.longitude == null), {
    message: "Give both coordinates or neither",
    path: ["latitude"],
  });

/** Marks a follow-up as done, optionally replacing its text with what came of it. */
export const completeActivityBody = z.object({ summary: clearable(text(5000)) }).strict();

export const followUpQuery = z.object({
  /** `mine`: assigned to the caller (the "My day" list). `all`: every open follow-up on the leads the caller may see. */
  scope: z.enum(["mine", "all"]).default("mine"),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const person = z.object({ name: z.string().nullable(), email: z.string() });

export const activityResponse = z.object({
  id: z.uuid(),
  /** An activity belongs to a lead, to a project, or (the history of a converted lead) to both. */
  leadId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  kind: z.enum(ACTIVITY_KINDS),
  summary: z.string().nullable(),
  dueAt: z.iso.datetime().nullable(),
  doneAt: z.iso.datetime().nullable(),
  assignee: person.extend({ userId: z.uuid() }).nullable(),
  location: z
    .object({
      text: z.string().nullable(),
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
    })
    .nullable(),
  by: person.nullable(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});

/** IANA time zone of the workspace: due times are typed and shown on its clock, wherever the user is. */
const timezone = z.string();

export const activityList = z.object({ items: z.array(activityResponse), timezone });

export const followUpList = z.object({
  items: z.array(
    activityResponse.extend({
      dueAt: z.iso.datetime(),
      lead: z.object({ id: z.uuid(), name: z.string() }).nullable(),
      project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
      bucket: z.enum(["overdue", "today", "later"]),
    }),
  ),
  timezone,
});

const label = z.object({ key: z.string().nullable(), name: z.string().nullable() });
/** A project's unified timeline: its activities, and the stage changes of the lead it came from. */
export const projectTimeline = z.object({
  items: z.array(activityResponse),
  stageEvents: z.array(
    z.object({
      id: z.uuid(),
      at: z.iso.datetime(),
      from: label.nullable(),
      to: label,
      lostReason: label.nullable(),
      by: z.object({ name: z.string().nullable(), email: z.string() }).nullable(),
    }),
  ),
  timezone,
});

export type CreateActivityBody = z.infer<typeof createActivityBody>;
export type UpdateActivityBody = z.infer<typeof updateActivityBody>;
export type CompleteActivityBody = z.infer<typeof completeActivityBody>;
export type FollowUpQuery = z.infer<typeof followUpQuery>;
export type ActivityResponse = z.infer<typeof activityResponse>;
