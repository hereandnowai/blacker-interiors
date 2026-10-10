import "server-only";
import { cache } from "react";
import type { ActivityKind } from "@/lib/activities";
import { rawApi } from "@/lib/api";

export const NOTIFICATION_KINDS = [
  "follow_up_due",
  "first_response_overdue",
  "lead_assigned",
  "quota_warning",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface Notification {
  id: string;
  kind: NotificationKind;
  /** The lead's or project's name as it was then, or `<scope>:<key>` of an allowance. */
  subject: string;
  leadId: string | null;
  projectId: string | null;
  activityId: string | null;
  activityKind: ActivityKind | null;
  dueAt: string | null;
  used: number | null;
  cap: number | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  items: Notification[];
  unread: number;
  nextCursor: string | null;
  timezone: string;
}

/** Where a notification leads: the project when it has one, else the lead; an allowance has no page of its own. */
export const notificationHref = (
  slug: string,
  n: Pick<Notification, "leadId" | "projectId">,
): string | null =>
  n.projectId ? `/t/${slug}/projects/${n.projectId}` : n.leadId ? `/t/${slug}/leads/${n.leadId}` : null;

/** The number on the bell. A failure shows no number; it never breaks the page around it. */
export const unreadNotifications = cache(async (slug: string): Promise<number> => {
  const r = await rawApi<{ unread: number }>("/notifications/unread-count", slug);
  return r?.status === 200 ? (r.body as { unread: number }).unread : 0;
});
