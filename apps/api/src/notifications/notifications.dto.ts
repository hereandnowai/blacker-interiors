import { ACTIVITY_KINDS, NOTIFICATION_KINDS } from "@designos/config";
import { z } from "zod";

export const notificationQuery = z.object({
  /** `unread`: only what has not been read yet. `all`: everything, newest first. */
  show: z.enum(["unread", "all"]).default("all"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Continues after the last item of the previous page (`nextCursor`). */
  cursor: z.string().max(200).optional(),
});

export const notificationResponse = z.object({
  id: z.uuid(),
  kind: z.enum(NOTIFICATION_KINDS),
  /** The lead's or project's name as it was when the notification was written, or `<scope>:<key>` of an allowance. */
  subject: z.string(),
  leadId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  activityId: z.uuid().nullable(),
  /** For a follow-up: the kind of work and when it is due. For an unanswered lead: when the answer was due. */
  activityKind: z.enum(ACTIVITY_KINDS).nullable(),
  dueAt: z.iso.datetime().nullable(),
  /** For an allowance: how much of it is used. */
  used: z.number().int().nullable(),
  cap: z.number().int().nullable(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export const notificationList = z.object({
  items: z.array(notificationResponse),
  /** How many the caller has not read yet, whatever the filter. */
  unread: z.number().int(),
  nextCursor: z.string().nullable(),
  /** IANA time zone of the workspace, for showing times on its clock. */
  timezone: z.string(),
});

export const unreadCount = z.object({ unread: z.number().int() });
export const readAllResponse = z.object({ marked: z.number().int() });

export type NotificationQuery = z.infer<typeof notificationQuery>;
export type NotificationResponse = z.infer<typeof notificationResponse>;
