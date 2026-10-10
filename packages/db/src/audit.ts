import { Prisma, type TenantTx } from "./client.js";
import { exactTime, pageAfter, type PageAfter } from "./paging.js";

/** One line of the audit log as a reader sees it (what changed is kept in the table, not listed here). */
export interface AuditEventRow {
  id: string;
  createdAt: Date;
  /** `createdAt` to the microsecond, as text: the page boundary for the next page (see paging.ts). */
  createdAtExact: string;
  actorUserId: string | null;
  actorKind: string;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string | null;
}

/**
 * The tenant's audit log, newest first. One request often writes several events in the same instant, so the page
 * boundary is the exact time (see paging.ts). Row-level security scopes the query to the tenant.
 */
export async function findAuditEvents(
  tx: TenantTx,
  filter: {
    entityType?: string;
    action?: string;
    from?: Date;
    to?: Date;
    cursor?: PageAfter;
    limit?: number;
  },
): Promise<AuditEventRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.entityType) where.push(Prisma.sql`a.entity_type = ${filter.entityType}`);
  if (filter.action) where.push(Prisma.sql`a.action = ${filter.action}`);
  if (filter.from) where.push(Prisma.sql`a.created_at >= ${filter.from}`);
  if (filter.to) where.push(Prisma.sql`a.created_at <= ${filter.to}`);
  if (filter.cursor) {
    const { at, id } = pageAfter(filter.cursor);
    where.push(Prisma.sql`(a.created_at, a.id) < (${at}, ${id})`);
  }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 201);
  const rows = await tx.$queryRaw<
    {
      id: string;
      created_at: Date;
      created_at_exact: string;
      actor_user_id: string | null;
      actor_kind: string;
      action: string;
      entity_type: string;
      entity_id: string | null;
      request_id: string | null;
    }[]
  >`
    SELECT a.id, a.created_at, ${exactTime(Prisma.sql`a.created_at`)} AS created_at_exact,
           a.actor_user_id, a.actor_kind, a.action, a.entity_type, a.entity_id, a.request_id
      FROM app.audit_events a
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    createdAtExact: r.created_at_exact,
    actorUserId: r.actor_user_id,
    actorKind: r.actor_kind,
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    requestId: r.request_id,
  }));
}
