import type { ActivityKind } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Read side of activities and follow-ups (Phase 1 S4 and S8). A row with `doneAt` happened; a row with `dueAt` and no
 * `doneAt` is a follow-up still to do. An activity belongs to a lead, to a project, or to both (a lead's history is
 * shared with the project it became). Row-level security scopes every query to the tenant; which leads and projects
 * a user may see is the caller's rule, the same one as for leads and projects themselves.
 */
export interface Person {
  name: string | null;
  email: string;
}

export interface ActivityRow {
  id: string;
  leadId: string | null;
  projectId: string | null;
  kind: ActivityKind;
  summary: string | null;
  dueAt: Date | null;
  doneAt: Date | null;
  assignee: (Person & { userId: string }) | null;
  /** Where a site visit or meeting takes place. Coordinates only when the map was used. */
  location: { text: string | null; latitude: number | null; longitude: number | null } | null;
  by: Person | null;
  createdBy: string | null;
  createdAt: Date;
}

export type FollowUpBucket = "overdue" | "today" | "later";

/** Whose records a user may see: all of them, only their own (the leads they own, the projects they are on), or none. */
export type Reach = "all" | "none" | { of: string };

export interface FollowUpRow extends ActivityRow {
  dueAt: Date;
  /** What the follow-up is about. One with both shows as the project: that is where the work now is. */
  lead: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  /** Overdue: due before now. Today: due later today, by the workspace's own clock. */
  bucket: FollowUpBucket;
}

interface Raw {
  id: string;
  lead_id: string | null;
  project_id: string | null;
  kind: string;
  summary: string | null;
  due_at: Date | null;
  done_at: Date | null;
  assignee_user_id: string | null;
  assignee_name: string | null;
  assignee_email: string | null;
  location_text: string | null;
  latitude: number | null;
  longitude: number | null;
  by_name: string | null;
  by_email: string | null;
  created_by: string | null;
  created_at: Date;
}

// Coordinates are stored as numeric(9,6); they leave the database as plain numbers for the map (they are not amounts).
const COLUMNS = Prisma.sql`
  a.id, a.lead_id, a.project_id, a.kind, a.summary, a.due_at, a.done_at, a.assignee_user_id, a.location_text,
  a.latitude::float8 AS latitude, a.longitude::float8 AS longitude, a.created_by, a.created_at,
  au.display_name AS assignee_name, au.email AS assignee_email, bu.display_name AS by_name, bu.email AS by_email`;
const PEOPLE = Prisma.sql`
  LEFT JOIN platform.users au ON au.id = a.assignee_user_id
  LEFT JOIN platform.users bu ON bu.id = a.created_by`;

const toRow = (r: Raw): ActivityRow => ({
  id: r.id,
  leadId: r.lead_id,
  projectId: r.project_id,
  kind: r.kind as ActivityKind,
  summary: r.summary,
  dueAt: r.due_at,
  doneAt: r.done_at,
  assignee:
    r.assignee_user_id && r.assignee_email
      ? { userId: r.assignee_user_id, name: r.assignee_name, email: r.assignee_email }
      : null,
  location:
    r.location_text !== null || r.latitude !== null
      ? { text: r.location_text, latitude: r.latitude, longitude: r.longitude }
      : null,
  by: r.by_email ? { name: r.by_name, email: r.by_email } : null,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

/**
 * Activities of one lead (`leadId`), of one project (`projectId`) or a single activity (`id`). Follow-ups still to do
 * come first, soonest first; then what happened, newest first.
 */
export async function findActivities(
  tx: TenantTx,
  filter: { leadId?: string; projectId?: string; id?: string },
): Promise<ActivityRow[]> {
  const where: Prisma.Sql[] = [];
  if (filter.leadId) {
    assertUuid(filter.leadId, "lead id");
    where.push(Prisma.sql`a.lead_id = ${filter.leadId}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`a.project_id = ${filter.projectId}::uuid`);
  }
  if (filter.id) {
    assertUuid(filter.id, "activity id");
    where.push(Prisma.sql`a.id = ${filter.id}::uuid`);
  }
  if (where.length === 0) throw new Error("findActivities needs a lead id, a project id or an activity id");
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT ${COLUMNS}
      FROM app.activities a ${PEOPLE}
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY (a.done_at IS NULL) DESC,
              CASE WHEN a.done_at IS NULL THEN a.due_at END ASC,
              a.done_at DESC, a.id DESC
     LIMIT 300`;
  return rows.map(toRow);
}

/**
 * Follow-ups still to do, soonest first, with the lead or project they are about. `assignee` limits them to one
 * person ("My day"). `leads` and `projects` say how far the caller's sight reaches: a follow-up is listed when its
 * lead or its project is within it.
 */
export async function openFollowUps(
  tx: TenantTx,
  filter: { assignee?: string; leads: Reach; projects: Reach; limit?: number },
): Promise<FollowUpRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`a.done_at IS NULL`, Prisma.sql`a.due_at IS NOT NULL`];
  if (filter.assignee) {
    assertUuid(filter.assignee, "user id");
    where.push(Prisma.sql`a.assignee_user_id = ${filter.assignee}::uuid`);
  }
  const reach = (r: Reach, all: Prisma.Sql, own: (userId: string) => Prisma.Sql): Prisma.Sql => {
    if (r === "all") return all;
    if (r === "none") return Prisma.sql`false`;
    assertUuid(r.of, "user id");
    return own(r.of);
  };
  const viaLead = reach(
    filter.leads,
    Prisma.sql`a.lead_id IS NOT NULL`,
    (userId) => Prisma.sql`l.owner_user_id = ${userId}::uuid`,
  );
  const viaProject = reach(
    filter.projects,
    Prisma.sql`a.project_id IS NOT NULL`,
    (userId) => Prisma.sql`EXISTS (SELECT 1 FROM app.project_members pm
                                    WHERE pm.tenant_id = a.tenant_id AND pm.project_id = a.project_id
                                      AND pm.user_id = ${userId}::uuid)`,
  );
  where.push(Prisma.sql`(${viaLead} OR ${viaProject})`);
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 200);
  const rows = await tx.$queryRaw<
    (Raw & { due_at: Date; lead_name: string | null; project_name: string | null; bucket: FollowUpBucket })[]
  >`
    SELECT ${COLUMNS}, l.name AS lead_name, p.name AS project_name,
           CASE WHEN a.due_at < now() THEN 'overdue'
                WHEN a.due_at < (date_trunc('day', now() AT TIME ZONE t.timezone) + interval '1 day')
                                AT TIME ZONE t.timezone THEN 'today'
                ELSE 'later' END AS bucket
      FROM app.activities a
      LEFT JOIN app.leads l ON l.tenant_id = a.tenant_id AND l.id = a.lead_id
      LEFT JOIN app.projects p ON p.tenant_id = a.tenant_id AND p.id = a.project_id
      JOIN platform.tenants t ON t.id = a.tenant_id
      ${PEOPLE}
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY a.due_at ASC, a.id ASC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    ...toRow(r),
    dueAt: r.due_at,
    lead: r.lead_id && r.lead_name !== null ? { id: r.lead_id, name: r.lead_name } : null,
    project: r.project_id && r.project_name !== null ? { id: r.project_id, name: r.project_name } : null,
    bucket: r.bucket,
  }));
}
