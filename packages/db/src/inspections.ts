import { inspectionPointsSchema, type InspectionResult, type InspectionStatus } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Inspections (PRD M13, Phase 5 S8; P5-Q18): checklists kept as templates, and inspections of a project started
 * from one. This module stores and reads; the API decides who may do what. Row-level security scopes every
 * query to the tenant.
 */
export interface InspectionTemplateRow {
  id: string;
  name: string;
  points: string[];
}

/** The workspace's checklists by name: all of them, or one by its id. */
export async function findInspectionTemplates(
  tx: TenantTx,
  filter: { id?: string } = {},
): Promise<InspectionTemplateRow[]> {
  if (filter.id) assertUuid(filter.id, "checklist id");
  const rows = await tx.inspection_templates.findMany({
    where: filter.id ? { id: filter.id } : {},
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, points: true },
  });
  return rows.flatMap((r) => {
    // A checklist that no longer passes validation is left out rather than trusted.
    const points = inspectionPointsSchema.safeParse(r.points);
    return points.success ? [{ id: r.id, name: r.name, points: points.data }] : [];
  });
}

/** Saves a checklist: a new one, or over the one with this id. Null when another one has that name. */
export async function saveInspectionTemplate(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; id: string | null; name: string; points: readonly string[] },
): Promise<{ id: string } | null> {
  assertUuid(o.tenantId, "tenant id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.id) assertUuid(o.id, "checklist id");
  const points = JSON.stringify(inspectionPointsSchema.parse(o.points));
  const taken = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.inspection_templates
     WHERE lower(name) = lower(${o.name}) AND id IS DISTINCT FROM ${o.id}::uuid`;
  if (taken[0]) return null;
  const rows = o.id
    ? await tx.$queryRaw<{ id: string }[]>`
        UPDATE app.inspection_templates SET name = ${o.name}, points = ${points}::jsonb
         WHERE id = ${o.id}::uuid RETURNING id`
    : await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO app.inspection_templates (tenant_id, name, points, created_by)
        VALUES (${o.tenantId}::uuid, ${o.name}, ${points}::jsonb, ${o.userId}::uuid) RETURNING id`;
  return rows[0] ?? null;
}

export async function deleteInspectionTemplate(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "checklist id");
  const gone = await tx.inspection_templates.deleteMany({ where: { id } });
  return gone.count > 0;
}

export interface InspectionPointRow {
  id: string;
  point: string;
  result: InspectionResult | null;
  note: string | null;
  /** The snag this point became, with its number and state. */
  snag: { id: string; seq: number; status: string } | null;
}

export interface InspectionRow {
  id: string;
  projectId: string;
  title: string;
  /** A calendar date as text, `YYYY-MM-DD`. */
  inspectedOn: string;
  status: InspectionStatus;
  notes: string | null;
  doneAt: Date | null;
  createdAt: Date;
  /** People by their names as they are now; null when they are no longer members. */
  startedBy: string | null;
  doneBy: string | null;
  /** How many points passed, failed, do not apply, and have not been looked at yet. */
  counts: { pass: number; fail: number; na: number; open: number };
  /** Only when one inspection is asked for by its id. */
  points: InspectionPointRow[];
}

/** Inspections: one by its id (with its points), or those of a project, newest first. */
export async function findInspections(
  tx: TenantTx,
  filter: { id?: string; projectId?: string; limit?: number },
): Promise<InspectionRow[]> {
  if (filter.id) assertUuid(filter.id, "inspection id");
  if (filter.projectId) assertUuid(filter.projectId, "project id");
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 300);
  const rows = await tx.$queryRaw<
    {
      id: string;
      project_id: string;
      title: string;
      inspected_on: string;
      status: string;
      notes: string | null;
      done_at: Date | null;
      created_at: Date;
      started_by: string | null;
      done_by: string | null;
      pass: number;
      fail: number;
      na: number;
      open: number;
    }[]
  >`
    SELECT i.id, i.project_id, i.title, i.inspected_on::text AS inspected_on, i.status, i.notes, i.done_at,
           i.created_at,
           (SELECT coalesce(u.display_name, u.email) FROM app.memberships m JOIN platform.users u ON u.id = m.user_id
             WHERE m.tenant_id = i.tenant_id AND m.user_id = i.created_by) AS started_by,
           (SELECT coalesce(u.display_name, u.email) FROM app.memberships m JOIN platform.users u ON u.id = m.user_id
             WHERE m.tenant_id = i.tenant_id AND m.user_id = i.done_by) AS done_by,
           (SELECT count(*) FILTER (WHERE p.result = 'pass')::int FROM app.inspection_points p
             WHERE p.inspection_id = i.id) AS pass,
           (SELECT count(*) FILTER (WHERE p.result = 'fail')::int FROM app.inspection_points p
             WHERE p.inspection_id = i.id) AS fail,
           (SELECT count(*) FILTER (WHERE p.result = 'na')::int FROM app.inspection_points p
             WHERE p.inspection_id = i.id) AS na,
           (SELECT count(*) FILTER (WHERE p.result IS NULL)::int FROM app.inspection_points p
             WHERE p.inspection_id = i.id) AS open
      FROM app.inspections i
     WHERE (${filter.id ?? null}::uuid IS NULL OR i.id = ${filter.id ?? null}::uuid)
       AND (${filter.projectId ?? null}::uuid IS NULL OR i.project_id = ${filter.projectId ?? null}::uuid)
     ORDER BY i.inspected_on DESC, i.created_at DESC, i.id
     LIMIT ${limit}`;
  const points = filter.id
    ? await tx.$queryRaw<
        {
          id: string;
          point: string;
          result: string | null;
          note: string | null;
          snag_id: string | null;
          snag_seq: number | null;
          snag_status: string | null;
        }[]
      >`
        SELECT p.id, p.point, p.result, p.note, s.id AS snag_id, s.seq AS snag_seq, s.status AS snag_status
          FROM app.inspection_points p
          LEFT JOIN app.site_items s ON s.tenant_id = p.tenant_id AND s.id = p.snag_id
         WHERE p.inspection_id = ${filter.id}::uuid
         ORDER BY p.position`
    : [];
  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    title: r.title,
    inspectedOn: r.inspected_on,
    status: r.status as InspectionStatus,
    notes: r.notes,
    doneAt: r.done_at,
    createdAt: r.created_at,
    startedBy: r.started_by,
    doneBy: r.done_by,
    counts: { pass: r.pass, fail: r.fail, na: r.na, open: r.open },
    points: points.map((p) => ({
      id: p.id,
      point: p.point,
      result: p.result as InspectionResult | null,
      note: p.note,
      snag:
        p.snag_id !== null && p.snag_seq !== null && p.snag_status !== null
          ? { id: p.snag_id, seq: p.snag_seq, status: p.snag_status }
          : null,
    })),
  }));
}

/**
 * Starts an inspection with the points of a checklist. When the sender chose an id that is there already,
 * nothing is written and that one is named (`created: false`); null when that id belongs to another project.
 */
export async function startInspection(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    projectId: string;
    id: string | null;
    title: string;
    inspectedOn: string;
    points: readonly string[];
  },
): Promise<{ id: string; created: boolean } | null> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.id) {
    assertUuid(o.id, "inspection id");
    const there = await tx.$queryRaw<{ project_id: string }[]>`
      SELECT project_id FROM app.inspections WHERE id = ${o.id}::uuid`;
    if (there[0]) return there[0].project_id === o.projectId ? { id: o.id, created: false } : null;
  }
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.inspections (id, tenant_id, project_id, title, inspected_on, created_by)
    VALUES (coalesce(${o.id}::uuid, gen_random_uuid()), ${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.title},
            ${o.inspectedOn}::date, ${o.userId}::uuid)
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("startInspection: nothing was written");
  for (const [position, point] of o.points.entries())
    await tx.$executeRaw`
      INSERT INTO app.inspection_points (tenant_id, inspection_id, position, point, created_by)
      VALUES (${o.tenantId}::uuid, ${made.id}::uuid, ${position}, ${point}, ${o.userId}::uuid)`;
  return { id: made.id, created: true };
}

/**
 * Keeps what was found at some points of an open inspection, and its notes. False when a point is not one of
 * this inspection's, or the inspection is not open (the caller then gives the whole step up).
 */
export async function answerInspection(
  tx: TenantTx,
  o: {
    id: string;
    notes: string | null | undefined;
    points: readonly { id: string; result: InspectionResult | null; note: string | null }[];
  },
): Promise<boolean> {
  assertUuid(o.id, "inspection id");
  const open = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.inspections WHERE id = ${o.id}::uuid AND status = 'open' FOR UPDATE`;
  if (!open[0]) return false;
  if (o.notes !== undefined)
    await tx.$executeRaw`UPDATE app.inspections SET notes = ${o.notes} WHERE id = ${o.id}::uuid`;
  for (const point of o.points) {
    assertUuid(point.id, "point id");
    const changed = await tx.$executeRaw`
      UPDATE app.inspection_points SET result = ${point.result}, note = ${point.note}
       WHERE id = ${point.id}::uuid AND inspection_id = ${o.id}::uuid`;
    if (changed === 0) return false;
  }
  return true;
}

/** Notes the snag a point became. False when the point already has one. */
export async function linkPointSnag(tx: TenantTx, o: { pointId: string; snagId: string }): Promise<boolean> {
  assertUuid(o.pointId, "point id");
  assertUuid(o.snagId, "snag id");
  const linked = await tx.$executeRaw`
    UPDATE app.inspection_points SET snag_id = ${o.snagId}::uuid
     WHERE id = ${o.pointId}::uuid AND snag_id IS NULL`;
  return linked > 0;
}

/** Says an inspection is done, or opens it again. False when it is not in the state it is moved from. */
export async function setInspectionStatus(
  tx: TenantTx,
  o: { id: string; to: InspectionStatus; userId: string | null },
): Promise<boolean> {
  assertUuid(o.id, "inspection id");
  if (o.userId) assertUuid(o.userId, "user id");
  const moved =
    o.to === "done"
      ? await tx.$executeRaw`
          UPDATE app.inspections SET status = 'done', done_at = now(), done_by = ${o.userId}::uuid
           WHERE id = ${o.id}::uuid AND status = 'open'`
      : await tx.$executeRaw`
          UPDATE app.inspections SET status = 'open', done_at = NULL, done_by = NULL
           WHERE id = ${o.id}::uuid AND status = 'done'`;
  return moved > 0;
}

/**
 * Removes an inspection that is still open. False when it is not there or done; "in_use" when one of its points
 * became a snag, which stays.
 */
export async function deleteInspection(tx: TenantTx, id: string): Promise<boolean | "in_use"> {
  assertUuid(id, "inspection id");
  const used = await tx.$queryRaw<{ used: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM app.inspection_points
                    WHERE inspection_id = ${id}::uuid AND snag_id IS NOT NULL) AS used`;
  if (used[0]?.used) return "in_use";
  const gone = await tx.$executeRaw`DELETE FROM app.inspections WHERE id = ${id}::uuid AND status = 'open'`;
  return gone > 0;
}
