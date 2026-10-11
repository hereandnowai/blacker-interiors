import type { Audience, CoverBox, PlanCrop, PlanReadingStatus, ReviewReason } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Readings of a floor plan's picture (Phase 3 S12 and S13; ADR-0011). A row follows one picture from "as
 * received" to "rooms read": what is personal is found and covered on our own server, a person looks where that
 * step is unsure, and only then may the covered copy be sent to AI. Row-level security scopes every query to the
 * tenant.
 */
export interface PlanReadingRow {
  id: string;
  floorPlanId: string | null;
  audience: Audience;
  sourceKey: string;
  sourceType: "image/jpeg" | "image/png";
  sourceSha256: string;
  crop: PlanCrop | null;
  status: PlanReadingStatus;
  width: number | null;
  height: number | null;
  preparedKey: string | null;
  found: CoverBox[];
  boxes: CoverBox[];
  confidence: number | null;
  reviewWhy: ReviewReason | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  coveredKey: string | null;
  coveredSha256: string | null;
  aiJobId: string | null;
  rooms: unknown;
  reason: string | null;
  createdBy: string | null;
  createdAt: Date;
}

interface Raw {
  id: string;
  floor_plan_id: string | null;
  audience: Audience;
  source_key: string;
  source_type: "image/jpeg" | "image/png";
  source_sha256: string;
  crop: PlanCrop | null;
  status: PlanReadingStatus;
  width: number | null;
  height: number | null;
  prepared_key: string | null;
  found: CoverBox[];
  boxes: CoverBox[];
  confidence: number | null;
  review_why: ReviewReason | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  covered_key: string | null;
  covered_sha256: string | null;
  ai_job_id: string | null;
  rooms: unknown;
  reason: string | null;
  created_by: string | null;
  created_at: Date;
}
const toRow = (r: Raw): PlanReadingRow => ({
  id: r.id,
  floorPlanId: r.floor_plan_id,
  audience: r.audience,
  sourceKey: r.source_key,
  sourceType: r.source_type,
  sourceSha256: r.source_sha256,
  crop: r.crop,
  status: r.status,
  width: r.width,
  height: r.height,
  preparedKey: r.prepared_key,
  found: r.found,
  boxes: r.boxes,
  confidence: r.confidence,
  reviewWhy: r.review_why,
  reviewedBy: r.reviewed_by,
  reviewedAt: r.reviewed_at,
  coveredKey: r.covered_key,
  coveredSha256: r.covered_sha256,
  aiJobId: r.ai_job_id,
  rooms: r.rooms ?? null,
  reason: r.reason,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

/** Starts a reading: the picture as received, and the part of it the person kept. It waits for the worker. */
export async function createPlanReading(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    floorPlanId: string | null;
    audience: Audience;
    sourceKey: string;
    sourceType: "image/jpeg" | "image/png";
    sourceSha256: string;
    crop: PlanCrop | null;
  },
): Promise<PlanReadingRow> {
  assertUuid(o.tenantId);
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.floorPlanId) assertUuid(o.floorPlanId, "floor plan id");
  const rows = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.plan_readings (tenant_id, floor_plan_id, audience, source_key, source_type, source_sha256, crop,
                                   created_by)
    VALUES (${o.tenantId}::uuid, ${o.floorPlanId}::uuid, ${o.audience}, ${o.sourceKey}, ${o.sourceType},
            ${o.sourceSha256}, ${o.crop ? JSON.stringify(o.crop) : null}::jsonb, ${o.userId}::uuid)
    RETURNING *`;
  const row = rows[0];
  if (!row) throw new Error("The reading was not recorded");
  return toRow(row);
}

/** A reading by its id; or the readings of a floor plan, newest first. */
export async function findPlanReadings(
  tx: TenantTx,
  o: { id: string } | { floorPlanId: string },
): Promise<PlanReadingRow[]> {
  if ("id" in o) {
    assertUuid(o.id, "reading id");
    const rows = await tx.$queryRaw<Raw[]>`SELECT * FROM app.plan_readings WHERE id = ${o.id}::uuid`;
    return rows.map(toRow);
  }
  assertUuid(o.floorPlanId, "floor plan id");
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT * FROM app.plan_readings WHERE floor_plan_id = ${o.floorPlanId}::uuid ORDER BY created_at DESC, id`;
  return rows.map(toRow);
}

/** The reading that an AI job was asked about, if there is one. */
export async function findPlanReadingForJob(tx: TenantTx, aiJobId: string): Promise<PlanReadingRow | null> {
  assertUuid(aiJobId, "job id");
  const rows = await tx.$queryRaw<Raw[]>`SELECT * FROM app.plan_readings WHERE ai_job_id = ${aiJobId}::uuid`;
  return rows[0] ? toRow(rows[0]) : null;
}

/**
 * What the worker found on a waiting reading. Clear: the covered copy is there and the reading is ready. Not
 * clear: a person has to look, and nothing is covered yet. False when the reading was not waiting any more.
 */
export async function savePlanFinding(
  tx: TenantTx,
  o: {
    id: string;
    width: number;
    height: number;
    preparedKey: string;
    found: readonly CoverBox[];
    confidence: number;
  } & ({ covered: { key: string; sha256: string } } | { reviewWhy: ReviewReason }),
): Promise<boolean> {
  assertUuid(o.id, "reading id");
  const clear = "covered" in o;
  const changed = await tx.$executeRaw`
    UPDATE app.plan_readings
       SET status = ${clear ? "ready" : "review"}, width = ${o.width}::int, height = ${o.height}::int,
           prepared_key = ${o.preparedKey}, found = ${JSON.stringify(o.found)}::jsonb,
           boxes = ${JSON.stringify(o.found)}::jsonb, confidence = ${Math.round(o.confidence)}::int,
           review_why = ${clear ? null : o.reviewWhy}, covered_key = ${clear ? o.covered.key : null},
           covered_sha256 = ${clear ? o.covered.sha256 : null}, reason = NULL
     WHERE id = ${o.id}::uuid AND status = 'waiting' AND reviewed_at IS NULL`;
  return changed > 0;
}

/**
 * A person's say on what is covered: the whole list of boxes as it should be. The reading waits for the worker
 * again, which covers exactly these. Allowed while a person is asked to look, and while the covered copy has
 * not been sent yet. Null when the reading is somewhere else.
 */
export async function coverPlanReading(
  tx: TenantTx,
  o: { id: string; boxes: readonly CoverBox[]; userId: string | null },
): Promise<PlanReadingRow | null> {
  assertUuid(o.id, "reading id");
  if (o.userId) assertUuid(o.userId, "user id");
  const rows = await tx.$queryRaw<Raw[]>`
    UPDATE app.plan_readings
       SET status = 'waiting', boxes = ${JSON.stringify(o.boxes)}::jsonb, reviewed_by = ${o.userId}::uuid,
           reviewed_at = now(), covered_key = NULL, covered_sha256 = NULL
     WHERE id = ${o.id}::uuid AND status IN ('review','ready') AND prepared_key IS NOT NULL
    RETURNING *`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** The covered copy made after a person's say: the reading is ready. False when it was not waiting for that. */
export async function savePlanCover(
  tx: TenantTx,
  o: { id: string; key: string; sha256: string },
): Promise<boolean> {
  assertUuid(o.id, "reading id");
  const changed = await tx.$executeRaw`
    UPDATE app.plan_readings
       SET status = 'ready', covered_key = ${o.key}, covered_sha256 = ${o.sha256}, reason = NULL
     WHERE id = ${o.id}::uuid AND status = 'waiting' AND reviewed_at IS NOT NULL`;
  return changed > 0;
}

/** Gives a waiting reading up, with the reason: the rooms are typed by hand. */
export async function failPlanReading(tx: TenantTx, o: { id: string; reason: string }): Promise<boolean> {
  assertUuid(o.id, "reading id");
  const changed = await tx.$executeRaw`
    UPDATE app.plan_readings SET status = 'failed', reason = ${o.reason.slice(0, 60)}
     WHERE id = ${o.id}::uuid AND status = 'waiting'`;
  return changed > 0;
}

/** AI was asked about a ready reading's covered copy. False when the reading was not ready. */
export async function startPlanRead(tx: TenantTx, o: { id: string; aiJobId: string }): Promise<boolean> {
  assertUuid(o.id, "reading id");
  assertUuid(o.aiJobId, "job id");
  const changed = await tx.$executeRaw`
    UPDATE app.plan_readings SET status = 'reading', ai_job_id = ${o.aiJobId}::uuid, reason = NULL
     WHERE id = ${o.id}::uuid AND status = 'ready'`;
  return changed > 0;
}

/** What came of asking AI: the rooms, or "by hand" with the reason. False when nothing was being read. */
export async function finishPlanRead(
  tx: TenantTx,
  o: { id: string } & ({ rooms: unknown } | { reason: string }),
): Promise<boolean> {
  assertUuid(o.id, "reading id");
  const read = "rooms" in o;
  const changed = await tx.$executeRaw`
    UPDATE app.plan_readings
       SET status = ${read ? "read" : "by_hand"}, rooms = ${read ? JSON.stringify(o.rooms) : null}::jsonb,
           reason = ${read ? null : o.reason.slice(0, 60)}
     WHERE id = ${o.id}::uuid AND status = 'reading'`;
  return changed > 0;
}

/**
 * Removes readings (one, or all of a floor plan) and says which stored copies went with them, so that the caller
 * can take those out of the object store. The picture as received is not among them: it belongs to the plan.
 */
export async function deletePlanReadings(
  tx: TenantTx,
  o: { id: string } | { floorPlanId: string },
): Promise<string[]> {
  const rows =
    "id" in o
      ? await tx.$queryRaw<{ prepared_key: string | null; covered_key: string | null }[]>`
          DELETE FROM app.plan_readings WHERE id = ${(assertUuid(o.id, "reading id"), o.id)}::uuid
          RETURNING prepared_key, covered_key`
      : await tx.$queryRaw<{ prepared_key: string | null; covered_key: string | null }[]>`
          DELETE FROM app.plan_readings
           WHERE floor_plan_id = ${(assertUuid(o.floorPlanId, "floor plan id"), o.floorPlanId)}::uuid
          RETURNING prepared_key, covered_key`;
  return rows.flatMap((r) => [r.prepared_key, r.covered_key]).filter((key): key is string => key !== null);
}

/**
 * The names on record for a floor plan's project: its client's, and the client's contacts'. The worker covers
 * any of them wherever they stand on the picture. Never stored with the reading and never sent anywhere.
 */
export async function planKnownNames(tx: TenantTx, floorPlanId: string): Promise<string[]> {
  assertUuid(floorPlanId, "floor plan id");
  const rows = await tx.$queryRaw<{ name: string }[]>`
    SELECT c.name
      FROM app.floor_plans f
      JOIN app.projects p ON p.id = f.project_id
      JOIN app.clients c ON c.id = p.client_id
     WHERE f.id = ${floorPlanId}::uuid
    UNION
    SELECT k.name
      FROM app.floor_plans f
      JOIN app.projects p ON p.id = f.project_id
      JOIN app.contacts k ON k.client_id = p.client_id
     WHERE f.id = ${floorPlanId}::uuid`;
  return rows.map((r) => r.name);
}
