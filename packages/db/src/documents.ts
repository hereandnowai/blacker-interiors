import { assertUuid, type TenantTx } from "./client.js";

/**
 * Printed documents other than quotes (ADR-0003, Phase 4 S3): a contract's PDF, later an invoice's. A row is one
 * printed document of something: what was printed (`input`), whether the file is there yet, and where. This module
 * only keeps the rows; the API decides what goes into a document, the worker prints it, and the object store holds
 * the file. Row-level security scopes every query to the tenant.
 */
export const DOCUMENT_KINDS = [
  "contract",
  "invoice",
  "receipt",
  "credit_note",
  "change_order",
  "purchase_order",
  "handover_pack",
  "design_deck",
  "indicative_deck",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type DocumentStatus = "pending" | "ready" | "failed";

/** A document still waiting after this long has lost its job (printing is given up long before): it is queued again. */
export const DOCUMENT_STALE_SECONDS = 600;

export interface DocumentRow {
  id: string;
  kind: DocumentKind;
  entityId: string;
  locale: string;
  status: DocumentStatus;
  inputHash: string;
  objectKey: string | null;
  sha256: string | null;
  bytes: number | null;
  pages: number | null;
  error: string | null;
  updatedAt: Date;
}

interface Raw {
  id: string;
  kind: string;
  entity_id: string;
  locale: string;
  status: string;
  input_hash: string;
  object_key: string | null;
  sha256: string | null;
  bytes: number | null;
  pages: number | null;
  error: string | null;
  updated_at: Date;
}

const toRow = (r: Raw): DocumentRow => ({
  id: r.id,
  kind: r.kind as DocumentKind,
  entityId: r.entity_id,
  locale: r.locale,
  status: r.status as DocumentStatus,
  inputHash: r.input_hash,
  objectKey: r.object_key,
  sha256: r.sha256,
  bytes: r.bytes,
  pages: r.pages,
  error: r.error,
  updatedAt: r.updated_at,
});

/**
 * Asks for a document. The same thing, language and input as before is the same document: it is returned as it
 * is, except that one whose printing failed, or that has waited so long that its job must be lost, is put back in
 * line. `queued` says whether the caller has to hand it to the worker.
 */
export async function requestDocument(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    kind: DocumentKind;
    entityId: string;
    locale: string;
    input: Record<string, unknown>;
    inputHash: string;
    staleAfterSeconds?: number;
  },
): Promise<{ document: DocumentRow; queued: boolean }> {
  assertUuid(o.tenantId);
  assertUuid(o.entityId, "entity id");
  if (o.userId) assertUuid(o.userId, "user id");
  const made = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.documents(tenant_id, kind, entity_id, locale, input, input_hash, created_by)
    VALUES (${o.tenantId}::uuid, ${o.kind}, ${o.entityId}::uuid, ${o.locale}, ${JSON.stringify(o.input)}::jsonb,
            ${o.inputHash}, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, kind, entity_id, locale, input_hash) DO NOTHING
    RETURNING *`;
  if (made[0]) return { document: toRow(made[0]), queued: true };
  const again = await tx.$queryRaw<Raw[]>`
    UPDATE app.documents SET status = 'pending', error = NULL
     WHERE kind = ${o.kind} AND entity_id = ${o.entityId}::uuid AND locale = ${o.locale}
       AND input_hash = ${o.inputHash}
       AND (status = 'failed'
            OR (status = 'pending'
                AND updated_at <= now() - make_interval(secs => ${o.staleAfterSeconds ?? DOCUMENT_STALE_SECONDS}::int)))
    RETURNING *`;
  if (again[0]) return { document: toRow(again[0]), queued: true };
  const found = await tx.$queryRaw<Raw[]>`
    SELECT * FROM app.documents
     WHERE kind = ${o.kind} AND entity_id = ${o.entityId}::uuid AND locale = ${o.locale}
       AND input_hash = ${o.inputHash}`;
  if (!found[0]) throw new Error("requestDocument: the document is neither new nor there");
  return { document: toRow(found[0]), queued: false };
}

/**
 * The printed documents of these things that are ready to be handed out, newest first. For a reader who may only
 * take what is already there (a client in the portal), never ask for a printing.
 */
export async function findReadyDocuments(
  tx: TenantTx,
  o: { kind: DocumentKind; entityIds: readonly string[] },
): Promise<DocumentRow[]> {
  for (const id of o.entityIds) assertUuid(id, "entity id");
  if (o.entityIds.length === 0) return [];
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT * FROM app.documents
     WHERE kind = ${o.kind} AND entity_id = ANY(${[...o.entityIds]}::uuid[]) AND status = 'ready'
     ORDER BY updated_at DESC, id`;
  return rows.map(toRow);
}

export async function getDocument(tx: TenantTx, id: string): Promise<DocumentRow | null> {
  assertUuid(id, "document id");
  const rows = await tx.$queryRaw<Raw[]>`SELECT * FROM app.documents WHERE id = ${id}::uuid`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** A document that is waiting to be printed, with what to print; null when it is not waiting (any more). */
export async function documentToPrint(
  tx: TenantTx,
  id: string,
): Promise<(DocumentRow & { input: Record<string, unknown> }) | null> {
  assertUuid(id, "document id");
  const rows = await tx.$queryRaw<(Raw & { input: Record<string, unknown> })[]>`
    SELECT * FROM app.documents WHERE id = ${id}::uuid AND status = 'pending' FOR UPDATE`;
  return rows[0] ? { ...toRow(rows[0]), input: rows[0].input } : null;
}

/**
 * Records that a document was printed and stored. Documents of the same thing and language that were asked for
 * before it are of no use any more: their rows go, and their files' keys are returned so that the caller can remove
 * the files.
 */
export async function finishDocument(
  tx: TenantTx,
  o: { id: string; objectKey: string; sha256: string; bytes: number; pages: number },
): Promise<{ done: boolean; stale: string[] }> {
  assertUuid(o.id, "document id");
  const done = await tx.$executeRaw`
    UPDATE app.documents
       SET status = 'ready', object_key = ${o.objectKey}, sha256 = ${o.sha256}, bytes = ${o.bytes}::int,
           pages = ${o.pages}::int, error = NULL
     WHERE id = ${o.id}::uuid AND status = 'pending'`;
  if (done === 0) return { done: false, stale: [] };
  // Only what was asked for before this one: a newer request that is still waiting must not be lost.
  const gone = await tx.$queryRaw<{ object_key: string | null }[]>`
    DELETE FROM app.documents d
     USING app.documents this
     WHERE this.id = ${o.id}::uuid AND d.tenant_id = this.tenant_id AND d.kind = this.kind
       AND d.entity_id = this.entity_id AND d.locale = this.locale AND d.created_at < this.created_at
    RETURNING d.object_key`;
  return { done: true, stale: gone.map((g) => g.object_key).filter((key): key is string => key !== null) };
}

/** Records that printing failed for good. The words are for the log and for whoever looks into it. */
export async function failDocument(tx: TenantTx, o: { id: string; error: string }): Promise<boolean> {
  assertUuid(o.id, "document id");
  const failed = await tx.$executeRaw`
    UPDATE app.documents SET status = 'failed', error = left(${o.error}, 500)
     WHERE id = ${o.id}::uuid AND status = 'pending'`;
  return failed > 0;
}

/**
 * Removes every document of a thing, or one document, and says where their files are kept so that the caller can
 * remove the files too. Used when the thing itself goes, and when a stored file turns out to be gone or damaged.
 */
export async function deleteDocuments(
  tx: TenantTx,
  o: { kind: DocumentKind; entityId: string; id?: string },
): Promise<string[]> {
  assertUuid(o.entityId, "entity id");
  if (o.id) assertUuid(o.id, "document id");
  const gone = await tx.documents.findMany({
    where: { kind: o.kind, entity_id: o.entityId, ...(o.id ? { id: o.id } : {}) },
    select: { id: true, object_key: true },
  });
  if (gone.length === 0) return [];
  await tx.documents.deleteMany({ where: { id: { in: gone.map((g) => g.id) } } });
  return gone.map((g) => g.object_key).filter((key): key is string => key !== null);
}

/** Where a document's file is kept in the object store: under its workspace, its kind and the thing it is of. */
export const documentKey = (
  tenantId: string,
  kind: DocumentKind,
  entityId: string,
  documentId: string,
): string => `tenants/${tenantId}/${kind}s/${entityId}/${documentId}.pdf`;
