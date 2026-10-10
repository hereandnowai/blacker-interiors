import { UPLOAD_EXTENSION, type AttachmentKind, type UploadType } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Files attached to records (Phase 4 S4). This module keeps the rows: what a file is, of what, and where it is
 * kept; the object store holds the file itself, and the API decides who may add, read or remove one. Row-level
 * security scopes every query to the tenant.
 */
export interface AttachmentRow {
  id: string;
  kind: AttachmentKind;
  entityId: string;
  fileName: string;
  contentType: UploadType;
  bytes: number;
  sha256: string;
  objectKey: string;
  createdAt: Date;
  createdBy: string | null;
}

interface Raw {
  id: string;
  kind: string;
  entity_id: string;
  file_name: string;
  content_type: string;
  bytes: number;
  sha256: string;
  object_key: string;
  created_at: Date;
  created_by: string | null;
}

const toRow = (r: Raw): AttachmentRow => ({
  id: r.id,
  kind: r.kind as AttachmentKind,
  entityId: r.entity_id,
  fileName: r.file_name,
  contentType: r.content_type as UploadType,
  bytes: r.bytes,
  sha256: r.sha256,
  objectKey: r.object_key,
  createdAt: r.created_at,
  createdBy: r.created_by,
});

/** Where a file is kept in the object store: under its workspace, what it is and the thing it belongs to. */
export const attachmentKey = (
  tenantId: string,
  kind: AttachmentKind,
  entityId: string,
  id: string,
  type: UploadType,
): string => `tenants/${tenantId}/${kind}/${entityId}/${id}.${UPLOAD_EXTENSION[type]}`;

/** The files of a thing, oldest first; one only when `id` is given. */
export async function findAttachments(
  tx: TenantTx,
  o: { kind: AttachmentKind; entityId: string; id?: string },
): Promise<AttachmentRow[]> {
  assertUuid(o.entityId, "entity id");
  if (o.id) assertUuid(o.id, "file id");
  const rows = await tx.attachments.findMany({
    where: { kind: o.kind, entity_id: o.entityId, ...(o.id ? { id: o.id } : {}) },
    orderBy: [{ created_at: "asc" }, { id: "asc" }],
    take: 100,
  });
  return rows.map(toRow);
}

/**
 * Records a file that is already in the object store under `objectKey`. The caller makes the id first (the key is
 * built from it), stores the file, and then calls this; null when the thing already carries `max` files.
 */
export async function addAttachment(
  tx: TenantTx,
  o: {
    id: string;
    tenantId: string;
    userId: string | null;
    kind: AttachmentKind;
    entityId: string;
    fileName: string;
    contentType: UploadType;
    bytes: number;
    sha256: string;
    objectKey: string;
    max: number;
  },
): Promise<AttachmentRow | null> {
  assertUuid(o.id, "file id");
  assertUuid(o.tenantId);
  assertUuid(o.entityId, "entity id");
  if (o.userId) assertUuid(o.userId, "user id");
  // Counted and added in one statement. The cap is a guard against piling files up, not an exact rule: two uploads
  // at the very same moment may both pass it.
  const rows = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.attachments(id, tenant_id, kind, entity_id, file_name, content_type, bytes, sha256, object_key,
                                created_by)
    SELECT ${o.id}::uuid, ${o.tenantId}::uuid, ${o.kind}, ${o.entityId}::uuid, ${o.fileName}, ${o.contentType},
           ${o.bytes}::int, ${o.sha256}, ${o.objectKey}, ${o.userId}::uuid
     WHERE (SELECT count(*) FROM app.attachments
             WHERE kind = ${o.kind} AND entity_id = ${o.entityId}::uuid) < ${o.max}::int
    RETURNING *`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** Removes a file's row and says where the file is kept, so that the caller can remove it; null when it is not there. */
export async function deleteAttachment(
  tx: TenantTx,
  o: { kind: AttachmentKind; entityId: string; id: string },
): Promise<string | null> {
  assertUuid(o.entityId, "entity id");
  assertUuid(o.id, "file id");
  const gone = await tx.$queryRaw<{ object_key: string }[]>`
    DELETE FROM app.attachments
     WHERE id = ${o.id}::uuid AND kind = ${o.kind} AND entity_id = ${o.entityId}::uuid
    RETURNING object_key`;
  return gone[0]?.object_key ?? null;
}
