import type { AttendanceStatus } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Work on site (PRD M13, Phase 5 S8): the daily site log and attendance. One log per project and day; one sheet
 * of attendance per project and day. Row-level security scopes every query to the tenant.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (value: string): string => {
  if (!DAY.test(value)) throw new Error("Not a day");
  return value;
};

export interface SiteLogRow {
  id: string;
  projectId: string;
  /** A calendar date as text, `YYYY-MM-DD`. */
  logDate: string;
  workDone: string;
  problems: string | null;
  planNext: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** Who wrote it last, by their name as it is now; null when they are no longer a member. */
  writtenBy: string | null;
  photos: number;
}

interface RawLog {
  id: string;
  project_id: string;
  log_date: string;
  work_done: string;
  problems: string | null;
  plan_next: string | null;
  created_at: Date;
  updated_at: Date;
  written_by: string | null;
  photos: number;
}

const toLog = (r: RawLog): SiteLogRow => ({
  id: r.id,
  projectId: r.project_id,
  logDate: r.log_date,
  workDone: r.work_done,
  problems: r.problems,
  planNext: r.plan_next,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  writtenBy: r.written_by,
  photos: r.photos,
});

/** A project's site logs, newest day first: one day's when `date` is given. */
export async function findSiteLogs(
  tx: TenantTx,
  o: { projectId: string; date?: string; limit?: number },
): Promise<SiteLogRow[]> {
  assertUuid(o.projectId, "project id");
  const only = o.date ? day(o.date) : null;
  const limit = Math.min(Math.max(o.limit ?? 60, 1), 400);
  const rows = await tx.$queryRaw<RawLog[]>`
    SELECT l.id, l.project_id, l.log_date::text AS log_date, l.work_done, l.problems, l.plan_next, l.created_at,
           l.updated_at, coalesce(u.display_name, u.email) AS written_by,
           (SELECT count(*)::int FROM app.attachments a
             WHERE a.kind = 'site_photo' AND a.entity_id = l.id) AS photos
      FROM app.site_logs l
      LEFT JOIN app.memberships m
             ON m.tenant_id = l.tenant_id AND m.user_id = coalesce(l.updated_by, l.created_by)
      LEFT JOIN platform.users u ON u.id = m.user_id
     WHERE l.project_id = ${o.projectId}::uuid AND (${only}::date IS NULL OR l.log_date = ${only}::date)
     ORDER BY l.log_date DESC
     LIMIT ${limit}`;
  return rows.map(toLog);
}

/**
 * Writes the log of a project's day: a new one, or over the one that is there (the later one wins; the audit
 * log keeps what was said before). Returns its id and whether it was new.
 */
export async function writeSiteLog(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    date: string;
    workDone: string;
    problems: string | null;
    planNext: string | null;
  },
): Promise<{ id: string; created: boolean }> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  const rows = await tx.$queryRaw<{ id: string; created: boolean }[]>`
    INSERT INTO app.site_logs (tenant_id, project_id, log_date, work_done, problems, plan_next, created_by)
    VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${day(o.date)}::date, ${o.workDone}, ${o.problems},
            ${o.planNext}, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, project_id, log_date) DO UPDATE
       SET work_done = EXCLUDED.work_done, problems = EXCLUDED.problems, plan_next = EXCLUDED.plan_next,
           updated_by = ${o.userId}::uuid
    RETURNING id, (xmax = 0) AS created`;
  const written = rows[0];
  if (!written) throw new Error("writeSiteLog: nothing was written");
  return written;
}

export interface AttendanceRow {
  id: string;
  name: string;
  trade: string | null;
  status: AttendanceStatus;
  dailyRateMinor: number | null;
  currency: string | null;
  note: string | null;
}

/** Who worked on a project's day, in the order of the sheet. */
export async function findAttendance(
  tx: TenantTx,
  o: { projectId: string; date: string },
): Promise<AttendanceRow[]> {
  assertUuid(o.projectId, "project id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      worker_name: string;
      trade: string | null;
      status: string;
      daily_rate_minor: bigint | null;
      currency: string | null;
      note: string | null;
    }[]
  >`
    SELECT id, worker_name, trade, status, daily_rate_minor, currency, note
      FROM app.site_attendance
     WHERE project_id = ${o.projectId}::uuid AND work_date = ${day(o.date)}::date
     ORDER BY position, lower(worker_name)`;
  return rows.map((r) => ({
    id: r.id,
    name: r.worker_name,
    trade: r.trade,
    status: r.status as AttendanceStatus,
    dailyRateMinor: r.daily_rate_minor === null ? null : Number(r.daily_rate_minor),
    currency: r.currency?.trim() ?? null,
    note: r.note,
  }));
}

/** Replaces the sheet of a project's day as a whole. */
export async function writeAttendance(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    date: string;
    workers: readonly {
      name: string;
      trade: string | null;
      status: AttendanceStatus;
      dailyRateMinor: number | null;
      currency: string | null;
      note: string | null;
    }[];
  },
): Promise<void> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  await tx.$executeRaw`
    DELETE FROM app.site_attendance
     WHERE project_id = ${o.projectId}::uuid AND work_date = ${day(o.date)}::date`;
  for (const [position, w] of o.workers.entries())
    await tx.$executeRaw`
      INSERT INTO app.site_attendance (tenant_id, project_id, work_date, position, worker_name, trade, status,
                                       daily_rate_minor, currency, note, created_by)
      VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.date}::date, ${position}, ${w.name}, ${w.trade},
              ${w.status}, ${w.dailyRateMinor}::bigint, ${w.currency}, ${w.note}, ${o.userId}::uuid)`;
}

/**
 * The workers a project has had lately, each as they were last listed (trade, rate): offered again on the next
 * day's sheet so that names are not typed twice.
 */
export async function knownWorkers(
  tx: TenantTx,
  o: { projectId: string; before: string },
): Promise<{ name: string; trade: string | null; dailyRateMinor: number | null }[]> {
  assertUuid(o.projectId, "project id");
  const rows = await tx.$queryRaw<
    { worker_name: string; trade: string | null; daily_rate_minor: bigint | null }[]
  >`
    SELECT DISTINCT ON (lower(btrim(worker_name))) worker_name, trade, daily_rate_minor
      FROM app.site_attendance
     WHERE project_id = ${o.projectId}::uuid AND work_date < ${day(o.before)}::date
       AND work_date >= ${o.before}::date - 60
     ORDER BY lower(btrim(worker_name)), work_date DESC
     LIMIT 200`;
  return rows.map((r) => ({
    name: r.worker_name,
    trade: r.trade,
    dailyRateMinor: r.daily_rate_minor === null ? null : Number(r.daily_rate_minor),
  }));
}

/** Per day of a project: how many were present, half a day and absent. Newest day first. */
export async function attendanceByDay(
  tx: TenantTx,
  o: { projectId: string; limit?: number },
): Promise<{ date: string; present: number; halfDay: number; absent: number }[]> {
  assertUuid(o.projectId, "project id");
  const limit = Math.min(Math.max(o.limit ?? 60, 1), 400);
  const rows = await tx.$queryRaw<{ work_date: string; present: number; half_day: number; absent: number }[]>`
    SELECT work_date::text AS work_date,
           count(*) FILTER (WHERE status = 'present')::int AS present,
           count(*) FILTER (WHERE status = 'half_day')::int AS half_day,
           count(*) FILTER (WHERE status = 'absent')::int AS absent
      FROM app.site_attendance
     WHERE project_id = ${o.projectId}::uuid
     GROUP BY work_date
     ORDER BY work_date DESC
     LIMIT ${limit}`;
  return rows.map((r) => ({ date: r.work_date, present: r.present, halfDay: r.half_day, absent: r.absent }));
}
