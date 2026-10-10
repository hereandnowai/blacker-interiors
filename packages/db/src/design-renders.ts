import type { RenderQuality } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Photo-like renders of a design (Phase 3 V5; ADR-0013). A row is a request and what became of it: waiting,
 * being rendered, done (with the design's picture that was made) or failed (with the reason). The scene and the
 * view are kept with the request. Row-level security scopes every query to the tenant.
 */
export type RenderStatus = "waiting" | "rendering" | "done" | "failed";

export interface DesignRenderRow {
  id: string;
  designId: string;
  title: string;
  quality: RenderQuality;
  status: RenderStatus;
  error: string | null;
  pictureId: string | null;
  seconds: number | null;
  createdAt: Date;
}

interface Raw {
  id: string;
  design_id: string;
  title: string;
  quality: RenderQuality;
  status: RenderStatus;
  error: string | null;
  picture_id: string | null;
  seconds: number | null;
  created_at: Date;
}
const toRow = (r: Raw): DesignRenderRow => ({
  id: r.id,
  designId: r.design_id,
  title: r.title,
  quality: r.quality,
  status: r.status,
  error: r.error,
  pictureId: r.picture_id,
  seconds: r.seconds,
  createdAt: r.created_at,
});

/** A design's renders, newest first; at most the last fifty. */
export async function findDesignRenders(tx: TenantTx, designId: string): Promise<DesignRenderRow[]> {
  assertUuid(designId, "design id");
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT id, design_id, title, quality, status, error, picture_id, seconds, created_at
      FROM app.design_renders
     WHERE design_id = ${designId}::uuid
     ORDER BY created_at DESC, id
     LIMIT 50`;
  return rows.map(toRow);
}

/**
 * A render of the same scene, view and quality that need not be made again: one that is waiting or being
 * rendered, or one that is done and whose picture is still with the design.
 */
export async function findSameRender(
  tx: TenantTx,
  o: { designId: string; sceneHash: string },
): Promise<DesignRenderRow | null> {
  assertUuid(o.designId, "design id");
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT r.id, r.design_id, r.title, r.quality, r.status, r.error, r.picture_id, r.seconds, r.created_at
      FROM app.design_renders r
     WHERE r.design_id = ${o.designId}::uuid AND r.scene_hash = ${o.sceneHash}
       AND (r.status IN ('waiting','rendering')
            OR (r.status = 'done' AND EXISTS (SELECT 1 FROM app.design_pictures p WHERE p.id = r.picture_id)))
     ORDER BY r.created_at DESC
     LIMIT 1`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** Records a request for a render, waiting for the worker. */
export async function createDesignRender(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    designId: string;
    title: string;
    quality: RenderQuality;
    scene: unknown;
    camera: unknown;
    sceneHash: string;
  },
): Promise<DesignRenderRow> {
  assertUuid(o.tenantId);
  assertUuid(o.designId, "design id");
  if (o.userId) assertUuid(o.userId, "user id");
  const rows = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.design_renders (tenant_id, design_id, title, quality, scene, camera, scene_hash, created_by)
    VALUES (${o.tenantId}::uuid, ${o.designId}::uuid, ${o.title}, ${o.quality}, ${JSON.stringify(o.scene)}::jsonb,
            ${JSON.stringify(o.camera)}::jsonb, ${o.sceneHash}, ${o.userId}::uuid)
    RETURNING id, design_id, title, quality, status, error, picture_id, seconds, created_at`;
  const row = rows[0];
  if (!row) throw new Error("The render request was not recorded");
  return toRow(row);
}

/** Whether a render is on record at all (the worker asks this before asking whether it is waiting). */
export async function designRenderExists(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "render id");
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM app.design_renders WHERE id = ${id}::uuid`;
  return rows.length > 0;
}

/**
 * Takes a waiting render for the worker: it is "rendering" from now on, and what Blender needs comes back. Null
 * when it is not waiting any more (taken already, or done), so that a job that runs twice renders once.
 */
export async function claimDesignRender(
  tx: TenantTx,
  id: string,
): Promise<{
  id: string;
  designId: string;
  title: string;
  quality: RenderQuality;
  scene: unknown;
  camera: unknown;
  createdBy: string | null;
} | null> {
  assertUuid(id, "render id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      design_id: string;
      title: string;
      quality: RenderQuality;
      scene: unknown;
      camera: unknown;
      created_by: string | null;
    }[]
  >`
    UPDATE app.design_renders SET status = 'rendering', started_at = now()
     WHERE id = ${id}::uuid AND status = 'waiting'
    RETURNING id, design_id, title, quality, scene, camera, created_by`;
  const row = rows[0];
  return row
    ? {
        id: row.id,
        designId: row.design_id,
        title: row.title,
        quality: row.quality,
        scene: row.scene,
        camera: row.camera,
        createdBy: row.created_by,
      }
    : null;
}

/** Says what became of a render that was being made: done with its picture, or failed with the reason. */
export async function finishDesignRender(
  tx: TenantTx,
  o: { id: string; seconds: number } & ({ pictureId: string } | { error: string }),
): Promise<boolean> {
  assertUuid(o.id, "render id");
  const done = "pictureId" in o;
  if (done) assertUuid(o.pictureId, "picture id");
  const changed = await tx.$executeRaw`
    UPDATE app.design_renders
       SET status = ${done ? "done" : "failed"}, picture_id = ${done ? o.pictureId : null}::uuid,
           error = ${done ? null : o.error.slice(0, 500)}, seconds = ${Math.max(0, Math.round(o.seconds))}::int,
           finished_at = now()
     WHERE id = ${o.id}::uuid AND status = 'rendering'`;
  return changed > 0;
}

/**
 * Gives up renders of a design that have been "rendering" for more than an hour: the worker that had them is
 * gone, and nothing will finish them. They are failed, so that the same view can be asked for again.
 */
export async function failLostRenders(tx: TenantTx, designId: string): Promise<number> {
  assertUuid(designId, "design id");
  return tx.$executeRaw`
    UPDATE app.design_renders
       SET status = 'failed', error = 'render_lost', finished_at = now()
     WHERE design_id = ${designId}::uuid AND status = 'rendering' AND started_at < now() - interval '1 hour'`;
}
