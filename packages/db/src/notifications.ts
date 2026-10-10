import {
  NOTIFICATION_FALLBACK_PERMISSION,
  type ActivityKind,
  type NotificationKind,
  type Permission,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * In-app notifications (PRD M15, Phase 1 S9). A row tells one person about one thing and keeps what they were told as
 * it was then (`subject`, `detail`). Row-level security scopes every query to the tenant; a person only ever reads and
 * changes their own rows, which every function here enforces through `userId`.
 */
export interface NotificationRow {
  id: string;
  kind: NotificationKind;
  /** The lead's or project's name at the time, or `<scope>:<key>` of an allowance. */
  subject: string;
  leadId: string | null;
  projectId: string | null;
  activityId: string | null;
  /** For a follow-up: what kind of work it is and when it is due. */
  activityKind: ActivityKind | null;
  dueAt: Date | null;
  /** For an allowance: how much of it is used. */
  used: number | null;
  cap: number | null;
  readAt: Date | null;
  createdAt: Date;
  /** `createdAt` to the microsecond, as the database holds it: pass it back as `before.at` for the next page. */
  createdAtExact: string;
}

interface Raw {
  id: string;
  kind: string;
  subject: string;
  lead_id: string | null;
  project_id: string | null;
  activity_id: string | null;
  detail: { activityKind?: string; dueAt?: string; used?: number; cap?: number };
  read_at: Date | null;
  created_at: Date;
  created_at_exact: string;
}

// A sweep writes many rows in the same instant, and a JavaScript date drops the microseconds: paging by it would skip
// rows. So the page boundary travels as the exact text.
const COLUMNS = Prisma.sql`
  n.id, n.kind, n.subject, n.lead_id, n.project_id, n.activity_id, n.detail, n.read_at, n.created_at,
  to_char(n.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact`;
const EXACT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

const toRow = (r: Raw): NotificationRow => ({
  id: r.id,
  kind: r.kind as NotificationKind,
  subject: r.subject,
  leadId: r.lead_id,
  projectId: r.project_id,
  activityId: r.activity_id,
  activityKind: (r.detail.activityKind as ActivityKind | undefined) ?? null,
  dueAt: r.detail.dueAt ? new Date(r.detail.dueAt) : null,
  used: r.detail.used ?? null,
  cap: r.detail.cap ?? null,
  readAt: r.read_at,
  createdAt: r.created_at,
  createdAtExact: r.created_at_exact,
});

/** One person's notifications, newest first. `before` continues after the last row of the previous page. */
export async function listNotifications(
  tx: TenantTx,
  filter: { userId: string; unreadOnly?: boolean; limit?: number; before?: { at: string; id: string } },
): Promise<NotificationRow[]> {
  assertUuid(filter.userId, "user id");
  const where: Prisma.Sql[] = [Prisma.sql`n.user_id = ${filter.userId}::uuid`];
  if (filter.unreadOnly) where.push(Prisma.sql`n.read_at IS NULL`);
  if (filter.before) {
    assertUuid(filter.before.id, "notification id");
    if (!EXACT.test(filter.before.at)) throw new Error("listNotifications: not a page boundary");
    where.push(
      Prisma.sql`(n.created_at, n.id) < (${filter.before.at}::timestamptz, ${filter.before.id}::uuid)`,
    );
  }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT ${COLUMNS}
      FROM app.notifications n
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY n.created_at DESC, n.id DESC
     LIMIT ${limit}`;
  return rows.map(toRow);
}

export async function unreadNotifications(tx: TenantTx, userId: string): Promise<number> {
  assertUuid(userId, "user id");
  const rows = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM app.notifications WHERE user_id = ${userId}::uuid AND read_at IS NULL`;
  return rows[0]?.n ?? 0;
}

/** Marks one of the person's notifications as read. Null when it is not theirs; reading twice keeps the first time. */
export async function markNotificationRead(
  tx: TenantTx,
  o: { userId: string; id: string },
): Promise<NotificationRow | null> {
  assertUuid(o.userId, "user id");
  assertUuid(o.id, "notification id");
  const rows = await tx.$queryRaw<Raw[]>`
    UPDATE app.notifications n SET read_at = coalesce(n.read_at, now())
     WHERE n.id = ${o.id}::uuid AND n.user_id = ${o.userId}::uuid
    RETURNING ${COLUMNS}`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** Marks everything the person has not read yet as read; returns how many that was. */
export function markAllNotificationsRead(tx: TenantTx, userId: string): Promise<number> {
  assertUuid(userId, "user id");
  return tx.$executeRaw`
    UPDATE app.notifications SET read_at = now() WHERE user_id = ${userId}::uuid AND read_at IS NULL`;
}

/** Active members whose role includes the permission. */
const membersWith = (permission: Permission): Prisma.Sql => Prisma.sql`
  SELECT m.tenant_id, m.user_id
    FROM app.memberships m
    JOIN platform.users u ON u.id = m.user_id AND u.status = 'active'
   WHERE m.status = 'active'
     AND EXISTS (SELECT 1 FROM app.role_permissions p
                  WHERE p.tenant_id = m.tenant_id AND p.role_id = m.role_id AND p.permission = ${permission})`;

/**
 * Tells someone that a lead is now theirs. Nothing is written when they did it themselves, or when the lead has gone.
 * `byUserId` is null when the assignment rules chose them.
 */
export async function notifyLeadAssigned(
  tx: TenantTx,
  o: { leadId: string; userId: string; byUserId: string | null },
): Promise<boolean> {
  assertUuid(o.leadId, "lead id");
  assertUuid(o.userId, "user id");
  if (o.byUserId === o.userId) return false;
  if (o.byUserId) assertUuid(o.byUserId, "user id");
  const written = await tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, lead_id, subject, created_by)
    SELECT l.tenant_id, ${o.userId}::uuid, 'lead_assigned', l.id, left(l.name, 300), ${o.byUserId}::uuid
      FROM app.leads l WHERE l.id = ${o.leadId}::uuid`;
  return written > 0;
}

/**
 * Tells the people who look after the workspace's settings that an allowance has reached 80% for its period. Call it
 * once per counter, when `consumeQuota` reports `crossed80`. Returns how many people were told.
 */
export function notifyQuotaWarning(
  tx: TenantTx,
  o: { scope: string; key: string; used: number; cap: number },
): Promise<number> {
  return tx.$executeRaw`
    INSERT INTO app.notifications(tenant_id, user_id, kind, subject, detail)
    SELECT r.tenant_id, r.user_id, 'quota_warning', ${`${o.scope}:${o.key}`},
           jsonb_build_object('used', ${o.used}::int, 'cap', ${o.cap}::int)
      FROM (${membersWith(NOTIFICATION_FALLBACK_PERMISSION.quota_warning)}) r`;
}

/**
 * The statements `raiseReminders` runs next to its stamps, so that a reminder and its notification are written
 * together or not at all. `due` and `late` are the rows that were just stamped.
 */
export const reminderNotifications = {
  /** A follow-up goes to whoever has to do it; one that sits on a project is filed under the project. */
  followUps: Prisma.sql`
    INSERT INTO app.notifications(tenant_id, user_id, kind, activity_id, lead_id, project_id, subject, detail)
    SELECT d.tenant_id, d.assignee_user_id, 'follow_up_due', d.id, d.lead_id, d.project_id,
           left(coalesce(p.name, l.name), 300),
           jsonb_build_object('activityKind', d.kind, 'dueAt', d.due_at)
      FROM due d
      LEFT JOIN app.leads l ON l.tenant_id = d.tenant_id AND l.id = d.lead_id
      LEFT JOIN app.projects p ON p.tenant_id = d.tenant_id AND p.id = d.project_id
     WHERE d.assignee_user_id IS NOT NULL
    RETURNING 1`,
  /** An unanswered lead goes to its owner; one without an owner to everyone who may hand out leads. */
  firstResponses: Prisma.sql`
    INSERT INTO app.notifications(tenant_id, user_id, kind, lead_id, subject, detail)
    SELECT late.tenant_id, r.user_id, 'first_response_overdue', late.id, left(late.name, 300),
           jsonb_build_object('dueAt', late.first_response_due_at)
      FROM late
      JOIN LATERAL (
        SELECT late.owner_user_id AS user_id WHERE late.owner_user_id IS NOT NULL
        UNION
        SELECT f.user_id FROM (${membersWith(NOTIFICATION_FALLBACK_PERMISSION.first_response_overdue)}) f
         WHERE late.owner_user_id IS NULL AND f.tenant_id = late.tenant_id
      ) r ON true
    RETURNING 1`,
};
