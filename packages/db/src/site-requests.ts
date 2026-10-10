import type { ChangeRequestSource, ChangeRequestStatus, SiteVisitStatus } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Change requests and client visits of a project (PRD M13, Phase 5 S8; P5-Q15, P5-Q17). This module stores and
 * reads; the API decides who may do what. Row-level security scopes every query to the tenant.
 */
export interface ChangeRequestRow {
  id: string;
  projectId: string;
  /** Counted per project. */
  seq: number;
  title: string;
  details: string | null;
  askedBy: ChangeRequestSource;
  status: ChangeRequestStatus;
  /** The change order it became, with its contract, number and state. */
  changeOrder: { id: string; contractId: string; seq: number; status: string } | null;
  declineReason: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  /** People by their names as they are now; null when they are no longer members. */
  raisedBy: string | null;
  decidedBy: string | null;
}

/** Change requests: one by its id, or those of a project; what is open first, then the newest. */
export async function findChangeRequests(
  tx: TenantTx,
  filter: { id?: string; projectId?: string },
): Promise<ChangeRequestRow[]> {
  if (filter.id) assertUuid(filter.id, "change request id");
  if (filter.projectId) assertUuid(filter.projectId, "project id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      project_id: string;
      seq: number;
      title: string;
      details: string | null;
      asked_by: string;
      status: string;
      change_order_id: string | null;
      order_contract_id: string | null;
      order_seq: number | null;
      order_status: string | null;
      decline_reason: string | null;
      decided_at: Date | null;
      created_at: Date;
      raised_by: string | null;
      decided_by: string | null;
    }[]
  >`
    SELECT r.id, r.project_id, r.seq, r.title, r.details, r.asked_by, r.status, r.change_order_id,
           o.contract_id AS order_contract_id, o.seq AS order_seq, o.status AS order_status, r.decline_reason,
           r.decided_at, r.created_at,
           (SELECT coalesce(u.display_name, u.email) FROM app.memberships m JOIN platform.users u ON u.id = m.user_id
             WHERE m.tenant_id = r.tenant_id AND m.user_id = r.created_by) AS raised_by,
           (SELECT coalesce(u.display_name, u.email) FROM app.memberships m JOIN platform.users u ON u.id = m.user_id
             WHERE m.tenant_id = r.tenant_id AND m.user_id = r.decided_by) AS decided_by
      FROM app.change_requests r
      LEFT JOIN app.change_orders o ON o.tenant_id = r.tenant_id AND o.id = r.change_order_id
     WHERE (${filter.id ?? null}::uuid IS NULL OR r.id = ${filter.id ?? null}::uuid)
       AND (${filter.projectId ?? null}::uuid IS NULL OR r.project_id = ${filter.projectId ?? null}::uuid)
     ORDER BY (r.status <> 'open'), r.created_at DESC, r.id
     LIMIT 300`;
  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    seq: r.seq,
    title: r.title,
    details: r.details,
    askedBy: r.asked_by as ChangeRequestSource,
    status: r.status as ChangeRequestStatus,
    changeOrder:
      r.change_order_id !== null &&
      r.order_contract_id !== null &&
      r.order_seq !== null &&
      r.order_status !== null
        ? { id: r.change_order_id, contractId: r.order_contract_id, seq: r.order_seq, status: r.order_status }
        : null,
    declineReason: r.decline_reason,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
    raisedBy: r.raised_by,
    decidedBy: r.decided_by,
  }));
}

/**
 * Writes a change request down with the next number of its project. When the sender chose an id that is there
 * already, nothing is written and that one is named (`created: false`); null when that id belongs to another
 * project.
 */
export async function raiseChangeRequest(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    id: string | null;
    title: string;
    details: string | null;
    askedBy: ChangeRequestSource;
  },
): Promise<{ id: string; created: boolean } | null> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.id) {
    assertUuid(o.id, "change request id");
    const there = await tx.$queryRaw<{ project_id: string }[]>`
      SELECT project_id FROM app.change_requests WHERE id = ${o.id}::uuid`;
    if (there[0]) return there[0].project_id === o.projectId ? { id: o.id, created: false } : null;
  }
  // One at a time per project, so that two written at the same moment do not take the same number.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`change_requests:${o.projectId}`}))`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.change_requests (id, tenant_id, project_id, seq, title, details, asked_by, created_by)
    SELECT coalesce(${o.id}::uuid, gen_random_uuid()), ${o.tenantId}::uuid, ${o.projectId}::uuid,
           coalesce((SELECT max(seq) FROM app.change_requests WHERE project_id = ${o.projectId}::uuid), 0) + 1,
           ${o.title}, ${o.details}, ${o.askedBy}, ${o.userId}::uuid
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("raiseChangeRequest: nothing was written");
  return { id: made.id, created: true };
}

/**
 * Marks an open change request of a project as taken up by a change order. False when it is not there, not of
 * that project, or not open (any more).
 */
export async function convertChangeRequest(
  tx: TenantTx,
  o: { id: string; projectId: string; changeOrderId: string; userId: string | null },
): Promise<boolean> {
  assertUuid(o.id, "change request id");
  assertUuid(o.projectId, "project id");
  assertUuid(o.changeOrderId, "change order id");
  if (o.userId) assertUuid(o.userId, "user id");
  const taken = await tx.$executeRaw`
    UPDATE app.change_requests
       SET status = 'converted', change_order_id = ${o.changeOrderId}::uuid, decided_at = now(),
           decided_by = ${o.userId}::uuid, decline_reason = NULL
     WHERE id = ${o.id}::uuid AND project_id = ${o.projectId}::uuid AND status = 'open'`;
  return taken > 0;
}

/** Declines an open change request with the reason, or opens a declined one again. False when it is in neither state. */
export async function decideChangeRequest(
  tx: TenantTx,
  o: { id: string; to: "declined" | "open"; userId: string | null; reason: string | null },
): Promise<boolean> {
  assertUuid(o.id, "change request id");
  if (o.userId) assertUuid(o.userId, "user id");
  const moved =
    o.to === "declined"
      ? await tx.$executeRaw`
          UPDATE app.change_requests
             SET status = 'declined', decline_reason = ${o.reason}, decided_at = now(), decided_by = ${o.userId}::uuid
           WHERE id = ${o.id}::uuid AND status = 'open'`
      : await tx.$executeRaw`
          UPDATE app.change_requests
             SET status = 'open', decline_reason = NULL, decided_at = NULL, decided_by = NULL
           WHERE id = ${o.id}::uuid AND status = 'declined'`;
  return moved > 0;
}

export interface SiteVisitRow {
  id: string;
  projectId: string;
  /** A calendar date as text, `YYYY-MM-DD`, and a time of day as `HH:mm` when one was given. */
  visitOn: string;
  visitTime: string | null;
  visitors: string;
  purpose: string;
  status: SiteVisitStatus;
  outcome: string | null;
  createdAt: Date;
  enteredBy: string | null;
}

/** Visits: one by its id, or those of a project, the latest day first. */
export async function findSiteVisits(
  tx: TenantTx,
  filter: { id?: string; projectId?: string },
): Promise<SiteVisitRow[]> {
  if (filter.id) assertUuid(filter.id, "visit id");
  if (filter.projectId) assertUuid(filter.projectId, "project id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      project_id: string;
      visit_on: string;
      visit_time: string | null;
      visitors: string;
      purpose: string;
      status: string;
      outcome: string | null;
      created_at: Date;
      entered_by: string | null;
    }[]
  >`
    SELECT v.id, v.project_id, v.visit_on::text AS visit_on, to_char(v.visit_time, 'HH24:MI') AS visit_time,
           v.visitors, v.purpose, v.status, v.outcome, v.created_at,
           (SELECT coalesce(u.display_name, u.email) FROM app.memberships m JOIN platform.users u ON u.id = m.user_id
             WHERE m.tenant_id = v.tenant_id AND m.user_id = v.created_by) AS entered_by
      FROM app.site_visits v
     WHERE (${filter.id ?? null}::uuid IS NULL OR v.id = ${filter.id ?? null}::uuid)
       AND (${filter.projectId ?? null}::uuid IS NULL OR v.project_id = ${filter.projectId ?? null}::uuid)
     ORDER BY v.visit_on DESC, v.visit_time DESC NULLS LAST, v.id
     LIMIT 300`;
  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    visitOn: r.visit_on,
    visitTime: r.visit_time,
    visitors: r.visitors,
    purpose: r.purpose,
    status: r.status as SiteVisitStatus,
    outcome: r.outcome,
    createdAt: r.created_at,
    enteredBy: r.entered_by,
  }));
}

export interface SiteVisitWrite {
  visitOn: string;
  visitTime: string | null;
  visitors: string;
  purpose: string;
}

/** Enters a visit. With an id that is there already nothing is written; null when it belongs to another project. */
export async function addSiteVisit(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; projectId: string; id: string | null; visit: SiteVisitWrite },
): Promise<{ id: string; created: boolean } | null> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.id) {
    assertUuid(o.id, "visit id");
    const there = await tx.$queryRaw<{ project_id: string }[]>`
      SELECT project_id FROM app.site_visits WHERE id = ${o.id}::uuid`;
    if (there[0]) return there[0].project_id === o.projectId ? { id: o.id, created: false } : null;
  }
  const w = o.visit;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.site_visits (id, tenant_id, project_id, visit_on, visit_time, visitors, purpose, created_by)
    VALUES (coalesce(${o.id}::uuid, gen_random_uuid()), ${o.tenantId}::uuid, ${o.projectId}::uuid,
            ${w.visitOn}::date, ${w.visitTime}::time, ${w.visitors}, ${w.purpose}, ${o.userId}::uuid)
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("addSiteVisit: nothing was written");
  return { id: made.id, created: true };
}

/** Changes a visit that is still planned. False when it is not there or no longer planned. */
export async function updateSiteVisit(
  tx: TenantTx,
  o: { id: string; visit: SiteVisitWrite },
): Promise<boolean> {
  assertUuid(o.id, "visit id");
  const w = o.visit;
  const changed = await tx.$executeRaw`
    UPDATE app.site_visits
       SET visit_on = ${w.visitOn}::date, visit_time = ${w.visitTime}::time, visitors = ${w.visitors},
           purpose = ${w.purpose}
     WHERE id = ${o.id}::uuid AND status = 'planned'`;
  return changed > 0;
}

/** Records what came of a planned visit, or that it was called off and why. False when it is no longer planned. */
export async function closeSiteVisit(
  tx: TenantTx,
  o: { id: string; to: "done" | "cancelled"; outcome: string },
): Promise<boolean> {
  assertUuid(o.id, "visit id");
  const closed = await tx.$executeRaw`
    UPDATE app.site_visits SET status = ${o.to}, outcome = ${o.outcome}
     WHERE id = ${o.id}::uuid AND status = 'planned'`;
  return closed > 0;
}
