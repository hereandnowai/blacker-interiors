import type { SiteItemKind, SiteItemPriority, SiteItemStatus } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Snags and issues of a project (PRD M13, Phase 5 S8). This module stores and reads; the API decides who may
 * move one from one state to the next. Row-level security scopes every query to the tenant.
 */
export interface SiteItemRow {
  id: string;
  projectId: string;
  kind: SiteItemKind;
  /** Counted per project and kind. */
  seq: number;
  title: string;
  details: string | null;
  location: string | null;
  priority: SiteItemPriority;
  assignedTo: string | null;
  /** A calendar date as text, `YYYY-MM-DD`. */
  dueOn: string | null;
  status: SiteItemStatus;
  fixedAt: Date | null;
  fixNote: string | null;
  closedAt: Date | null;
  closeNote: string | null;
  reopenedAt: Date | null;
  reopenReason: string | null;
  createdAt: Date;
  /** People by their names as they are now; null when they are no longer members. */
  raisedBy: string | null;
  fixedBy: string | null;
  closedBy: string | null;
  photos: number;
}

interface Raw {
  id: string;
  project_id: string;
  kind: string;
  seq: number;
  title: string;
  details: string | null;
  location: string | null;
  priority: string;
  assigned_to: string | null;
  due_on: string | null;
  status: string;
  fixed_at: Date | null;
  fix_note: string | null;
  closed_at: Date | null;
  close_note: string | null;
  reopened_at: Date | null;
  reopen_reason: string | null;
  created_at: Date;
  raised_by: string | null;
  fixed_by: string | null;
  closed_by: string | null;
  photos: number;
}

const toRow = (r: Raw): SiteItemRow => ({
  id: r.id,
  projectId: r.project_id,
  kind: r.kind as SiteItemKind,
  seq: r.seq,
  title: r.title,
  details: r.details,
  location: r.location,
  priority: r.priority as SiteItemPriority,
  assignedTo: r.assigned_to,
  dueOn: r.due_on,
  status: r.status as SiteItemStatus,
  fixedAt: r.fixed_at,
  fixNote: r.fix_note,
  closedAt: r.closed_at,
  closeNote: r.close_note,
  reopenedAt: r.reopened_at,
  reopenReason: r.reopen_reason,
  createdAt: r.created_at,
  raisedBy: r.raised_by,
  fixedBy: r.fixed_by,
  closedBy: r.closed_by,
  photos: r.photos,
});

/** The name of a member, as a scalar subquery on a column that holds a user's id. */
const nameOf = (column: Prisma.Sql): Prisma.Sql => Prisma.sql`
  (SELECT coalesce(u.display_name, u.email)
     FROM app.memberships m JOIN platform.users u ON u.id = m.user_id
    WHERE m.tenant_id = i.tenant_id AND m.user_id = ${column})`;

/**
 * Snags and issues: one by its id, or those of a project, of a kind or in a state; what is open first, then the
 * newest.
 */
export async function findSiteItems(
  tx: TenantTx,
  filter: { id?: string; projectId?: string; kind?: SiteItemKind; status?: SiteItemStatus; limit?: number },
): Promise<SiteItemRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "item id");
    where.push(Prisma.sql`i.id = ${filter.id}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`i.project_id = ${filter.projectId}::uuid`);
  }
  if (filter.kind) where.push(Prisma.sql`i.kind = ${filter.kind}`);
  if (filter.status) where.push(Prisma.sql`i.status = ${filter.status}`);
  const limit = Math.min(Math.max(filter.limit ?? 300, 1), 500);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT i.id, i.project_id, i.kind, i.seq, i.title, i.details, i.location, i.priority, i.assigned_to,
           i.due_on::text AS due_on, i.status, i.fixed_at, i.fix_note, i.closed_at, i.close_note, i.reopened_at,
           i.reopen_reason, i.created_at,
           ${nameOf(Prisma.sql`i.created_by`)} AS raised_by,
           ${nameOf(Prisma.sql`i.fixed_by`)} AS fixed_by,
           ${nameOf(Prisma.sql`i.closed_by`)} AS closed_by,
           (SELECT count(*)::int FROM app.attachments a
             WHERE a.kind = 'site_item_photo' AND a.entity_id = i.id) AS photos
      FROM app.site_items i
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY (i.status = 'closed'), (i.status = 'fixed'), i.created_at DESC, i.id
     LIMIT ${limit}`;
  return rows.map(toRow);
}

export interface SiteItemWrite {
  title: string;
  details: string | null;
  location: string | null;
  priority: SiteItemPriority;
  assignedTo: string | null;
  dueOn: string | null;
}

/**
 * Raises a snag or an issue with the next number of its project and kind. When the sender chose an id that is
 * there already, nothing is written and that one is named (`created: false`); null when that id belongs to
 * another project or kind, which is nobody's honest mistake.
 */
export async function raiseSiteItem(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    id: string | null;
    kind: SiteItemKind;
    item: SiteItemWrite;
  },
): Promise<{ id: string; created: boolean } | null> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.id) {
    assertUuid(o.id, "item id");
    const there = await tx.$queryRaw<{ project_id: string; kind: string }[]>`
      SELECT project_id, kind FROM app.site_items WHERE id = ${o.id}::uuid`;
    if (there[0])
      return there[0].project_id === o.projectId && there[0].kind === o.kind
        ? { id: o.id, created: false }
        : null;
  }
  // One at a time per project, so that two raised at the same moment do not take the same number.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`site_items:${o.projectId}`}))`;
  const w = o.item;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.site_items (id, tenant_id, project_id, kind, seq, title, details, location, priority,
                                assigned_to, due_on, created_by)
    SELECT coalesce(${o.id}::uuid, gen_random_uuid()), ${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.kind},
           coalesce((SELECT max(seq) FROM app.site_items
                      WHERE project_id = ${o.projectId}::uuid AND kind = ${o.kind}), 0) + 1,
           ${w.title}, ${w.details}, ${w.location}, ${w.priority}, ${w.assignedTo}, ${w.dueOn}::date,
           ${o.userId}::uuid
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("raiseSiteItem: nothing was written");
  return { id: made.id, created: true };
}

/** Rewrites a snag or an issue that is not closed. False when it is not there, or closed. */
export async function updateSiteItem(tx: TenantTx, o: { id: string; item: SiteItemWrite }): Promise<boolean> {
  assertUuid(o.id, "item id");
  const w = o.item;
  const changed = await tx.$executeRaw`
    UPDATE app.site_items
       SET title = ${w.title}, details = ${w.details}, location = ${w.location}, priority = ${w.priority},
           assigned_to = ${w.assignedTo}, due_on = ${w.dueOn}::date
     WHERE id = ${o.id}::uuid AND status <> 'closed'`;
  return changed > 0;
}

/**
 * Moves a snag or an issue from one of the states in `from` to another, and keeps who did it and what they said.
 * False when it is in none of those states (any more).
 */
export async function moveSiteItem(
  tx: TenantTx,
  o: {
    id: string;
    from: readonly SiteItemStatus[];
    to: SiteItemStatus;
    userId: string | null;
    note: string | null;
  },
): Promise<boolean> {
  assertUuid(o.id, "item id");
  if (o.userId) assertUuid(o.userId, "user id");
  const moved = await tx.$executeRaw`
    UPDATE app.site_items
       SET status = ${o.to},
           fixed_at = CASE WHEN ${o.to} = 'fixed' THEN now() WHEN ${o.to} = 'open' THEN NULL ELSE fixed_at END,
           fixed_by = CASE WHEN ${o.to} = 'fixed' THEN ${o.userId}::uuid WHEN ${o.to} = 'open' THEN NULL
                           ELSE fixed_by END,
           fix_note = CASE WHEN ${o.to} = 'fixed' THEN ${o.note} WHEN ${o.to} = 'open' THEN NULL
                           ELSE fix_note END,
           closed_at = CASE WHEN ${o.to} = 'closed' THEN now() ELSE NULL END,
           closed_by = CASE WHEN ${o.to} = 'closed' THEN ${o.userId}::uuid ELSE NULL END,
           close_note = CASE WHEN ${o.to} = 'closed' THEN ${o.note} ELSE NULL END,
           reopened_at = CASE WHEN ${o.to} = 'open' THEN now() ELSE reopened_at END,
           reopen_reason = CASE WHEN ${o.to} = 'open' THEN ${o.note} ELSE reopen_reason END
     WHERE id = ${o.id}::uuid AND status IN (${Prisma.join([...o.from])})`;
  return moved > 0;
}

/** How many snags and issues of a project are in each state. */
export async function countSiteItems(
  tx: TenantTx,
  projectId: string,
): Promise<{ kind: SiteItemKind; status: SiteItemStatus; n: number }[]> {
  assertUuid(projectId, "project id");
  const rows = await tx.$queryRaw<{ kind: string; status: string; n: number }[]>`
    SELECT kind, status, count(*)::int AS n FROM app.site_items
     WHERE project_id = ${projectId}::uuid GROUP BY kind, status`;
  return rows.map((r) => ({ kind: r.kind as SiteItemKind, status: r.status as SiteItemStatus, n: r.n }));
}
