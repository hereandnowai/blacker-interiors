import { assertUuid, type TenantTx } from "./client.js";

/**
 * Quote PDFs (PRD M8, ADR-0003, Phase 2 S8). A row is one printed document: what was printed (`input`), whether the
 * file is there yet, and where. This module only keeps the rows; the API decides what goes into a document, the
 * worker prints it, and the object store holds the file. Row-level security scopes every query to the tenant.
 */
export type QuoteDocumentStatus = "pending" | "ready" | "failed";

export interface QuoteDocumentRow {
  id: string;
  quoteId: string;
  versionId: string;
  locale: string;
  status: QuoteDocumentStatus;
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
  quote_id: string;
  version_id: string;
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

const toRow = (r: Raw): QuoteDocumentRow => ({
  id: r.id,
  quoteId: r.quote_id,
  versionId: r.version_id,
  locale: r.locale,
  status: r.status as QuoteDocumentStatus,
  inputHash: r.input_hash,
  objectKey: r.object_key,
  sha256: r.sha256,
  bytes: r.bytes,
  pages: r.pages,
  error: r.error,
  updatedAt: r.updated_at,
});

/** A document still waiting after this long has lost its job (printing is given up long before): it is queued again. */
export const QUOTE_DOCUMENT_STALE_SECONDS = 600;

/**
 * Asks for a document. The same version, language and input as before is the same document: it is returned as it
 * is, except that one whose printing failed, or that has waited so long that its job must be lost, is put back in
 * line. `queued` says whether the caller has to hand it to the worker.
 */
export async function requestQuoteDocument(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    quoteId: string;
    versionId: string;
    locale: string;
    input: Record<string, unknown>;
    inputHash: string;
    staleAfterSeconds?: number;
  },
): Promise<{ document: QuoteDocumentRow; queued: boolean }> {
  assertUuid(o.tenantId);
  assertUuid(o.quoteId, "quote id");
  assertUuid(o.versionId, "version id");
  if (o.userId) assertUuid(o.userId, "user id");
  const made = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.quote_documents(tenant_id, quote_id, version_id, locale, input, input_hash, created_by)
    VALUES (${o.tenantId}::uuid, ${o.quoteId}::uuid, ${o.versionId}::uuid, ${o.locale},
            ${JSON.stringify(o.input)}::jsonb, ${o.inputHash}, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, version_id, locale, input_hash) DO NOTHING
    RETURNING *`;
  if (made[0]) return { document: toRow(made[0]), queued: true };
  const again = await tx.$queryRaw<Raw[]>`
    UPDATE app.quote_documents SET status = 'pending', error = NULL
     WHERE version_id = ${o.versionId}::uuid AND locale = ${o.locale} AND input_hash = ${o.inputHash}
       AND (status = 'failed'
            OR (status = 'pending'
                AND updated_at <= now() - make_interval(secs => ${o.staleAfterSeconds ?? QUOTE_DOCUMENT_STALE_SECONDS}::int)))
    RETURNING *`;
  if (again[0]) return { document: toRow(again[0]), queued: true };
  const found = await tx.$queryRaw<Raw[]>`
    SELECT * FROM app.quote_documents
     WHERE version_id = ${o.versionId}::uuid AND locale = ${o.locale} AND input_hash = ${o.inputHash}`;
  if (!found[0]) throw new Error("requestQuoteDocument: the document is neither new nor there");
  return { document: toRow(found[0]), queued: false };
}

/** The printed PDFs of these quote versions that are ready to be handed out, newest first. */
export async function findReadyQuoteDocuments(
  tx: TenantTx,
  versionIds: readonly string[],
): Promise<QuoteDocumentRow[]> {
  for (const id of versionIds) assertUuid(id, "version id");
  if (versionIds.length === 0) return [];
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT * FROM app.quote_documents
     WHERE version_id = ANY(${[...versionIds]}::uuid[]) AND status = 'ready'
     ORDER BY updated_at DESC, id`;
  return rows.map(toRow);
}

export async function getQuoteDocument(tx: TenantTx, id: string): Promise<QuoteDocumentRow | null> {
  assertUuid(id, "document id");
  const rows = await tx.$queryRaw<Raw[]>`SELECT * FROM app.quote_documents WHERE id = ${id}::uuid`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** A document that is waiting to be printed, with what to print; null when it is not waiting (any more). */
export async function quoteDocumentToPrint(
  tx: TenantTx,
  id: string,
): Promise<(QuoteDocumentRow & { input: Record<string, unknown> }) | null> {
  assertUuid(id, "document id");
  const rows = await tx.$queryRaw<(Raw & { input: Record<string, unknown> })[]>`
    SELECT * FROM app.quote_documents WHERE id = ${id}::uuid AND status = 'pending' FOR UPDATE`;
  return rows[0] ? { ...toRow(rows[0]), input: rows[0].input } : null;
}

/**
 * Records that a document was printed and stored. Documents of the same version and language that were asked for
 * before it are of no use any more: their rows go, and their files' keys are returned so that the caller can remove
 * the files.
 */
export async function finishQuoteDocument(
  tx: TenantTx,
  o: { id: string; objectKey: string; sha256: string; bytes: number; pages: number },
): Promise<{ done: boolean; stale: string[] }> {
  assertUuid(o.id, "document id");
  const done = await tx.$queryRaw<{ version_id: string; locale: string }[]>`
    UPDATE app.quote_documents
       SET status = 'ready', object_key = ${o.objectKey}, sha256 = ${o.sha256}, bytes = ${o.bytes}::int,
           pages = ${o.pages}::int, error = NULL
     WHERE id = ${o.id}::uuid AND status = 'pending'
    RETURNING version_id, locale`;
  const row = done[0];
  if (!row) return { done: false, stale: [] };
  // Only what was asked for before this one: a newer request that is still waiting must not be lost.
  const gone = await tx.$queryRaw<{ object_key: string | null }[]>`
    DELETE FROM app.quote_documents d
     USING app.quote_documents this
     WHERE this.id = ${o.id}::uuid AND d.tenant_id = this.tenant_id
       AND d.version_id = ${row.version_id}::uuid AND d.locale = ${row.locale} AND d.created_at < this.created_at
    RETURNING d.object_key`;
  return { done: true, stale: gone.map((g) => g.object_key).filter((key): key is string => key !== null) };
}

/** Records that printing failed for good. The words are for the log and for whoever looks into it. */
export async function failQuoteDocument(tx: TenantTx, o: { id: string; error: string }): Promise<boolean> {
  assertUuid(o.id, "document id");
  const failed = await tx.$executeRaw`
    UPDATE app.quote_documents SET status = 'failed', error = left(${o.error}, 500)
     WHERE id = ${o.id}::uuid AND status = 'pending'`;
  return failed > 0;
}

/** The keys of every stored file of a quote, or of one of its versions: what to remove from the store with it. */
export async function quoteDocumentKeys(
  tx: TenantTx,
  o: { quoteId: string; versionId?: string },
): Promise<string[]> {
  assertUuid(o.quoteId, "quote id");
  if (o.versionId) assertUuid(o.versionId, "version id");
  const rows = await tx.quote_documents.findMany({
    where: {
      quote_id: o.quoteId,
      ...(o.versionId ? { version_id: o.versionId } : {}),
      object_key: { not: null },
    },
    select: { object_key: true },
  });
  return rows.map((r) => r.object_key).filter((key): key is string => key !== null);
}

/** Where a document's file is kept in the object store: under its workspace and quote, named by the document. */
export const quoteDocumentKey = (tenantId: string, quoteId: string, documentId: string): string =>
  `tenants/${tenantId}/quotes/${quoteId}/${documentId}.pdf`;
