import {
  addWorkingMinutes,
  DEFAULT_FIRST_RESPONSE_MINUTES,
  DEFAULT_WORKING_CALENDAR,
  firstResponseMinutesSchema,
  workingCalendarSchema,
  type WorkingCalendar,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { reminderNotifications } from "./notifications.js";

/**
 * Working calendar, first-response timer and reminders (Phase 1 S4). The calendar and the response time are tenant
 * settings; a tenant that has set neither gets the defaults. Row-level security scopes every query to the tenant.
 */
export const WORKING_CALENDAR_KEY = "crm.working_calendar";
export const FIRST_RESPONSE_KEY = "crm.first_response_minutes";

export interface CrmSettings {
  calendar: WorkingCalendar;
  firstResponseMinutes: number;
  /** IANA time zone of the tenant; the calendar's hours and dates are on this clock. */
  timezone: string;
}

/** A stored value that no longer passes validation is ignored in favour of the default, never trusted. */
export async function crmSettings(tx: TenantTx, tenantId: string): Promise<CrmSettings> {
  assertUuid(tenantId);
  const tenant = await tx.tenants.findUnique({ where: { id: tenantId }, select: { timezone: true } });
  if (!tenant) throw new Error("crmSettings: the tenant does not exist");
  const rows = await tx.tenant_settings.findMany({
    where: { key: { in: [WORKING_CALENDAR_KEY, FIRST_RESPONSE_KEY] } },
    select: { key: true, value: true },
  });
  const value = (key: string): unknown => rows.find((r) => r.key === key)?.value;
  const calendar = workingCalendarSchema.safeParse(value(WORKING_CALENDAR_KEY));
  const minutes = firstResponseMinutesSchema.safeParse(value(FIRST_RESPONSE_KEY));
  return {
    calendar: calendar.success ? calendar.data : DEFAULT_WORKING_CALENDAR,
    firstResponseMinutes: minutes.success ? minutes.data : DEFAULT_FIRST_RESPONSE_MINUTES,
    timezone: tenant.timezone,
  };
}

export async function saveCrmSettings(
  tx: TenantTx,
  o: { tenantId: string; calendar: WorkingCalendar; firstResponseMinutes: number; userId: string | null },
): Promise<void> {
  assertUuid(o.tenantId);
  const calendar = workingCalendarSchema.parse(o.calendar);
  const entries: [string, Prisma.InputJsonValue][] = [
    [
      WORKING_CALENDAR_KEY,
      { ...calendar, days: [...calendar.days].sort(), holidays: [...calendar.holidays].sort() },
    ],
    [FIRST_RESPONSE_KEY, firstResponseMinutesSchema.parse(o.firstResponseMinutes)],
  ];
  for (const [key, value] of entries) {
    await tx.tenant_settings.upsert({
      where: { tenant_id_key: { tenant_id: o.tenantId, key } },
      update: { value },
      create: { tenant_id: o.tenantId, key, value, created_by: o.userId },
      select: { id: true },
    });
  }
}

/** When a lead that arrives at `from` should have had its first response, counted in the tenant's working time. */
export const firstResponseDue = (settings: CrmSettings, from: Date): Date =>
  addWorkingMinutes(from, settings.firstResponseMinutes, settings.calendar, settings.timezone);

export interface AwaitingResponse {
  lead: { id: string; name: string };
  dueAt: Date;
  overdue: boolean;
  owner: { userId: string; name: string | null; email: string } | null;
}

/**
 * Open leads nobody has answered yet, most urgent first. `owner` limits them to one person's leads; `orUnassigned` adds
 * the leads that have no owner (for someone who sees every lead and may pick them up).
 */
export async function awaitingFirstResponse(
  tx: TenantTx,
  filter: { owner?: string; orUnassigned?: boolean; limit?: number },
): Promise<AwaitingResponse[]> {
  const where: Prisma.Sql[] = [
    Prisma.sql`l.status = 'open'`,
    Prisma.sql`l.first_response_at IS NULL`,
    Prisma.sql`l.first_response_due_at IS NOT NULL`,
  ];
  if (filter.owner) {
    assertUuid(filter.owner, "user id");
    where.push(
      filter.orUnassigned
        ? Prisma.sql`(l.owner_user_id = ${filter.owner}::uuid OR l.owner_user_id IS NULL)`
        : Prisma.sql`l.owner_user_id = ${filter.owner}::uuid`,
    );
  }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const rows = await tx.$queryRaw<
    {
      id: string;
      name: string;
      due_at: Date;
      overdue: boolean;
      owner_user_id: string | null;
      owner_name: string | null;
      owner_email: string | null;
    }[]
  >`
    SELECT l.id, l.name, l.first_response_due_at AS due_at, l.first_response_due_at <= now() AS overdue,
           l.owner_user_id, u.display_name AS owner_name, u.email AS owner_email
      FROM app.leads l
      LEFT JOIN platform.users u ON u.id = l.owner_user_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY l.first_response_due_at ASC, l.id ASC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    lead: { id: r.id, name: r.name },
    dueAt: r.due_at,
    overdue: r.overdue,
    owner:
      r.owner_user_id && r.owner_email
        ? { userId: r.owner_user_id, name: r.owner_name, email: r.owner_email }
        : null,
  }));
}

export interface RemindersRaised {
  /** Follow-ups that are due within the lead time (or already overdue) and had no reminder yet. */
  followUps: number;
  /** Open leads whose first response is overdue and had no alert yet. */
  firstResponses: number;
}

/**
 * Raises each reminder and each "first response overdue" alert once for the tenant of this transaction: the row is
 * stamped, an audit event written and the people concerned notified in the same statement, so a retry never raises it
 * twice. A follow-up goes to whoever has to do it; an unanswered lead to its owner, or to everyone who may hand out
 * leads when it has none.
 */
export async function raiseReminders(
  tx: TenantTx,
  o: { followUpLeadMinutes: number },
): Promise<RemindersRaised> {
  if (!Number.isInteger(o.followUpLeadMinutes) || o.followUpLeadMinutes < 0)
    throw new Error("raiseReminders: the lead time must be a whole number of minutes");
  // The stamp, its audit event and the notification are one statement: all of them happen, or none.
  const followUps = await tx.$queryRaw<{ n: number }[]>`
    WITH due AS (
      UPDATE app.activities SET reminded_at = now()
       WHERE done_at IS NULL AND reminded_at IS NULL AND due_at IS NOT NULL
         AND due_at <= now() + make_interval(mins => ${o.followUpLeadMinutes}::int)
      RETURNING tenant_id, id, lead_id, project_id, kind, due_at, assignee_user_id),
    audited AS (
      INSERT INTO app.audit_events(tenant_id, actor_kind, action, entity_type, entity_id)
      SELECT tenant_id, 'system', 'system.follow_up.reminder', 'activity', id::text FROM due
      RETURNING 1),
    told AS (${reminderNotifications.followUps})
    SELECT count(*)::int AS n FROM due`;
  const firstResponses = await tx.$queryRaw<{ n: number }[]>`
    WITH late AS (
      UPDATE app.leads SET first_response_alerted_at = now()
       WHERE status = 'open' AND first_response_at IS NULL AND first_response_alerted_at IS NULL
         AND first_response_due_at <= now()
      RETURNING tenant_id, id, name, owner_user_id, first_response_due_at),
    audited AS (
      INSERT INTO app.audit_events(tenant_id, actor_kind, action, entity_type, entity_id)
      SELECT tenant_id, 'system', 'system.lead.first_response_overdue', 'lead', id::text FROM late
      RETURNING 1),
    told AS (${reminderNotifications.firstResponses})
    SELECT count(*)::int AS n FROM late`;
  return { followUps: followUps[0]?.n ?? 0, firstResponses: firstResponses[0]?.n ?? 0 };
}
