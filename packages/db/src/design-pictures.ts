import type { DesignPictureSource, UploadType } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * The pictures of a design (Phase 3 V1): a render of a room that the designer uploaded, later also one taken
 * from the 3D view or rendered by the app. The file itself is an attachment of the design (kind
 * `design_picture`); a row here says what the picture is called on its page of the deck, where it comes in the
 * order and whether it goes into the deck. Removing the attachment removes the row. Row-level security scopes
 * every query to the tenant.
 */
export interface DesignPictureRow {
  id: string;
  title: string;
  inDeck: boolean;
  source: DesignPictureSource;
  fileName: string;
  contentType: UploadType;
  bytes: number;
  sha256: string;
  objectKey: string;
}

/** A design's pictures in their order. */
export async function findDesignPictures(tx: TenantTx, designId: string): Promise<DesignPictureRow[]> {
  assertUuid(designId, "design id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      title: string;
      in_deck: boolean;
      source: DesignPictureSource;
      file_name: string;
      content_type: UploadType;
      bytes: number;
      sha256: string;
      object_key: string;
    }[]
  >`
    SELECT p.id, p.title, p.in_deck, p.source, a.file_name, a.content_type, a.bytes, a.sha256, a.object_key
      FROM app.design_pictures p
      JOIN app.attachments a ON a.id = p.id
     WHERE p.design_id = ${designId}::uuid
     ORDER BY p.position, p.created_at, p.id`;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    inDeck: r.in_deck,
    source: r.source,
    fileName: r.file_name,
    contentType: r.content_type,
    bytes: r.bytes,
    sha256: r.sha256,
    objectKey: r.object_key,
  }));
}

/**
 * Records a picture whose file is already an attachment of the design under the same id: it goes to the end,
 * and into the deck. False when the design is not there or is no longer a draft.
 */
export async function addDesignPicture(
  tx: TenantTx,
  o: {
    id: string;
    tenantId: string;
    userId: string | null;
    designId: string;
    title: string;
    source: DesignPictureSource;
  },
): Promise<boolean> {
  assertUuid(o.id, "picture id");
  assertUuid(o.tenantId);
  assertUuid(o.designId, "design id");
  if (o.userId) assertUuid(o.userId, "user id");
  const added = await tx.$executeRaw`
    INSERT INTO app.design_pictures (id, tenant_id, design_id, position, title, source, created_by)
    SELECT ${o.id}::uuid, ${o.tenantId}::uuid, d.id,
           (SELECT coalesce(max(position) + 1, 0) FROM app.design_pictures WHERE design_id = d.id),
           ${o.title}, ${o.source}, ${o.userId}::uuid
      FROM app.designs d
     WHERE d.id = ${o.designId}::uuid AND d.status = 'draft'`;
  return added > 0;
}

/**
 * Writes the pictures of a draft again as a list: their order, what each is called and whether it goes into the
 * deck. The list names every picture of the design once; false when it does not, or when the design is not there
 * or is no longer a draft.
 */
export async function arrangeDesignPictures(
  tx: TenantTx,
  o: { designId: string; pictures: readonly { id: string; title: string; inDeck: boolean }[] },
): Promise<boolean> {
  assertUuid(o.designId, "design id");
  for (const picture of o.pictures) assertUuid(picture.id, "picture id");
  const draft = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.designs WHERE id = ${o.designId}::uuid AND status = 'draft' FOR UPDATE`;
  if (draft.length === 0) return false;
  const there = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.design_pictures WHERE design_id = ${o.designId}::uuid`;
  const named = new Set(o.pictures.map((picture) => picture.id));
  if (named.size !== o.pictures.length || named.size !== there.length || there.some((p) => !named.has(p.id)))
    return false;
  for (const [position, picture] of o.pictures.entries()) {
    await tx.$executeRaw`
      UPDATE app.design_pictures
         SET position = ${position}, title = ${picture.title}, in_deck = ${picture.inDeck}
       WHERE id = ${picture.id}::uuid AND design_id = ${o.designId}::uuid`;
  }
  return true;
}
