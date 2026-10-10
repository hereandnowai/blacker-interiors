import { Prisma } from "./generated/client.js";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * A project's floor plans (PRD M3; Phase 3 S3; ADR-0005). The plan is one JSON document in the shape of
 * `packages/floorplan`; whoever calls has checked it against that schema. The rooms are kept as rows as well,
 * written again on every save. Row-level security scopes every query to the tenant.
 */
export const FLOOR_PLAN_SOURCES = ["image", "pdf", "dxf", "manual", "form"] as const;
export type FloorPlanSource = (typeof FLOOR_PLAN_SOURCES)[number];
export const FLOOR_PLAN_STATUSES = ["draft", "ai_unverified", "verified"] as const;
export type FloorPlanStatus = (typeof FLOOR_PLAN_STATUSES)[number];

/** A room as it is kept beside the document. Areas and lengths are text, exact: mm² and mm with decimals. */
export interface FloorPlanRoomRow {
  key: string;
  name: string;
  type: string;
  areaMm2: string;
  statedText: string | null;
  statedWidthMm: string | null;
  statedLengthMm: string | null;
}

export interface FloorPlanRow {
  id: string;
  projectId: string;
  name: string;
  sourceKind: FloorPlanSource;
  status: FloorPlanStatus;
  verifiedBy: string | null;
  verifiedByName: string | null;
  verifiedAt: Date | null;
  schemaVersion: number;
  /** The document; null in a list, where it is not read. */
  data: unknown;
  areaMm2: string;
  roomCount: number;
  rooms: FloorPlanRoomRow[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Floor plans, oldest first: one by its id (with its document and its rooms), or a project's (without the
 * documents: a list does not need them).
 */
export async function findFloorPlans(
  tx: TenantTx,
  o: { id?: string; projectId?: string },
): Promise<FloorPlanRow[]> {
  if (o.id) assertUuid(o.id, "floor plan id");
  if (o.projectId) assertUuid(o.projectId, "project id");
  if (!o.id && !o.projectId) throw new Error("A floor plan is asked for by its id or by its project");
  const where = o.id ? Prisma.sql`fp.id = ${o.id}::uuid` : Prisma.sql`fp.project_id = ${o.projectId}::uuid`;
  const rows = await tx.$queryRaw<
    {
      id: string;
      project_id: string;
      name: string;
      source_kind: FloorPlanSource;
      status: FloorPlanStatus;
      verified_by: string | null;
      verified_by_name: string | null;
      verified_at: Date | null;
      schema_version: number;
      data: unknown;
      area_mm2: string;
      room_count: number;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    SELECT fp.id, fp.project_id, fp.name, fp.source_kind, fp.status, fp.verified_by,
           coalesce(u.display_name, u.email) AS verified_by_name, fp.verified_at, fp.schema_version,
           ${o.id ? Prisma.sql`fp.data` : Prisma.sql`NULL::jsonb`} AS data, fp.area_mm2::text AS area_mm2,
           (SELECT count(*)::int FROM app.floor_plan_rooms r WHERE r.floor_plan_id = fp.id) AS room_count,
           fp.created_at, fp.updated_at
      FROM app.floor_plans fp
      LEFT JOIN platform.users u ON u.id = fp.verified_by
     WHERE ${where}
     ORDER BY fp.created_at, fp.id`;
  const rooms = o.id
    ? await tx.$queryRaw<
        {
          room_key: string;
          name: string;
          room_type: string;
          area_mm2: string;
          stated_text: string | null;
          stated_width_mm: string | null;
          stated_length_mm: string | null;
        }[]
      >`
        SELECT room_key, name, room_type, area_mm2::text AS area_mm2, stated_text,
               stated_width_mm::text AS stated_width_mm, stated_length_mm::text AS stated_length_mm
          FROM app.floor_plan_rooms WHERE floor_plan_id = ${o.id}::uuid ORDER BY position`
    : [];
  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    name: r.name,
    sourceKind: r.source_kind,
    status: r.status,
    verifiedBy: r.verified_by,
    verifiedByName: r.verified_by_name,
    verifiedAt: r.verified_at,
    schemaVersion: r.schema_version,
    data: r.data,
    areaMm2: r.area_mm2,
    roomCount: r.room_count,
    rooms: rooms.map((room) => ({
      key: room.room_key,
      name: room.name,
      type: room.room_type,
      areaMm2: room.area_mm2,
      statedText: room.stated_text,
      statedWidthMm: room.stated_width_mm,
      statedLengthMm: room.stated_length_mm,
    })),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/** What is written with a plan: its document, and what was worked out from it. */
export interface FloorPlanWrite {
  name: string;
  sourceKind: FloorPlanSource;
  status: FloorPlanStatus;
  schemaVersion: number;
  data: unknown;
  areaMm2: string;
  rooms: FloorPlanRoomRow[];
}

const DECIMAL = /^\d{1,18}(\.\d{1,6})?$/;
function assertDecimal(value: string | null, what: string): void {
  if (value !== null && !DECIMAL.test(value)) throw new Error(`${what} is not a plain decimal number`);
}

async function writeRooms(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; planId: string; rooms: readonly FloorPlanRoomRow[] },
): Promise<void> {
  await tx.$executeRaw`DELETE FROM app.floor_plan_rooms WHERE floor_plan_id = ${o.planId}::uuid`;
  for (const [position, room] of o.rooms.entries()) {
    assertDecimal(room.areaMm2, "A room's area");
    assertDecimal(room.statedWidthMm, "A room's stated width");
    assertDecimal(room.statedLengthMm, "A room's stated length");
    await tx.$executeRaw`
      INSERT INTO app.floor_plan_rooms (tenant_id, floor_plan_id, room_key, position, name, room_type, area_mm2,
                                        stated_text, stated_width_mm, stated_length_mm, created_by)
      VALUES (${o.tenantId}::uuid, ${o.planId}::uuid, ${room.key}, ${position}, ${room.name}, ${room.type},
              ${room.areaMm2}::numeric, ${room.statedText}, ${room.statedWidthMm}::numeric,
              ${room.statedLengthMm}::numeric, ${o.userId}::uuid)`;
  }
}

/**
 * Keeps a new floor plan under the id its document carries, with its rooms. The status of a new plan is never
 * "verified": a person verifies it afterwards.
 */
export async function createFloorPlan(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; projectId: string; id: string; plan: FloorPlanWrite },
): Promise<void> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  assertUuid(o.id, "floor plan id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.plan.status === "verified") throw new Error("A new floor plan is not verified yet");
  assertDecimal(o.plan.areaMm2, "The plan's area");
  await tx.$executeRaw`
    INSERT INTO app.floor_plans (id, tenant_id, project_id, name, source_kind, status, schema_version, data, area_mm2,
                                 created_by, updated_by)
    VALUES (${o.id}::uuid, ${o.tenantId}::uuid, ${o.projectId}::uuid, ${o.plan.name}, ${o.plan.sourceKind},
            ${o.plan.status}, ${o.plan.schemaVersion}, ${JSON.stringify(o.plan.data)}::jsonb,
            ${o.plan.areaMm2}::numeric, ${o.userId}::uuid, ${o.userId}::uuid)`;
  await writeRooms(tx, { tenantId: o.tenantId, userId: o.userId, planId: o.id, rooms: o.plan.rooms });
}

/**
 * Writes a plan again: its name, its document and its rooms. Whoever verified it is forgotten unless the new
 * status is "verified" too (the caller decides whether a change needs checking again). False when it is not
 * there.
 */
export async function saveFloorPlan(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; id: string; plan: FloorPlanWrite },
): Promise<boolean> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.id, "floor plan id");
  if (o.userId) assertUuid(o.userId, "user id");
  assertDecimal(o.plan.areaMm2, "The plan's area");
  const keep = o.plan.status === "verified";
  const changed = await tx.$executeRaw`
    UPDATE app.floor_plans
       SET name = ${o.plan.name}, source_kind = ${o.plan.sourceKind}, status = ${o.plan.status},
           schema_version = ${o.plan.schemaVersion}, data = ${JSON.stringify(o.plan.data)}::jsonb,
           area_mm2 = ${o.plan.areaMm2}::numeric, updated_by = ${o.userId}::uuid,
           verified_by = CASE WHEN ${keep} THEN verified_by ELSE NULL END,
           verified_at = CASE WHEN ${keep} THEN coalesce(verified_at, now()) ELSE NULL END
     WHERE id = ${o.id}::uuid`;
  if (changed === 0) return false;
  await writeRooms(tx, { tenantId: o.tenantId, userId: o.userId, planId: o.id, rooms: o.plan.rooms });
  return true;
}

/**
 * Marks a plan as checked by a person, or takes that back. The document carries the same status, so it is
 * handed in as it now reads. False when the plan is not there.
 */
export async function setFloorPlanVerified(
  tx: TenantTx,
  o: { id: string; userId: string | null; verified: boolean; data: unknown },
): Promise<boolean> {
  assertUuid(o.id, "floor plan id");
  if (o.userId) assertUuid(o.userId, "user id");
  const changed = await tx.$executeRaw`
    UPDATE app.floor_plans
       SET status = ${o.verified ? "verified" : "draft"}, data = ${JSON.stringify(o.data)}::jsonb,
           verified_by = ${o.verified ? o.userId : null}::uuid,
           verified_at = CASE WHEN ${o.verified} THEN now() ELSE NULL END,
           updated_by = ${o.userId}::uuid
     WHERE id = ${o.id}::uuid`;
  return changed > 0;
}

/** Removes a plan with its rooms. False when it is not there. */
export async function deleteFloorPlan(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "floor plan id");
  return (await tx.$executeRaw`DELETE FROM app.floor_plans WHERE id = ${id}::uuid`) > 0;
}
