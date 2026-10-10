import { assertUuid, type TenantTx } from "./client.js";

/**
 * The handover of a project (PRD M13, Phase 5 S8; P5-Q16): what is said at handover, and the files that go into
 * the pack. Row-level security scopes every query to the tenant.
 */
export interface HandoverRow {
  /** Calendar date as text, `YYYY-MM-DD`. */
  handedOverOn: string | null;
  warrantyNotes: string | null;
  notes: string | null;
}

/** What was noted for a project's handover; all empty while nothing was. */
export async function findHandover(tx: TenantTx, projectId: string): Promise<HandoverRow> {
  assertUuid(projectId, "project id");
  const rows = await tx.$queryRaw<
    { handed_over_on: string | null; warranty_notes: string | null; notes: string | null }[]
  >`
    SELECT handed_over_on::text AS handed_over_on, warranty_notes, notes
      FROM app.project_handovers WHERE project_id = ${projectId}::uuid`;
  const r = rows[0];
  return {
    handedOverOn: r?.handed_over_on ?? null,
    warrantyNotes: r?.warranty_notes ?? null,
    notes: r?.notes ?? null,
  };
}

export async function saveHandover(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; projectId: string; handover: HandoverRow },
): Promise<void> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  const h = o.handover;
  await tx.$executeRaw`
    INSERT INTO app.project_handovers (tenant_id, project_id, handed_over_on, warranty_notes, notes, created_by)
    VALUES (${o.tenantId}::uuid, ${o.projectId}::uuid, ${h.handedOverOn}::date, ${h.warrantyNotes}, ${h.notes},
            ${o.userId}::uuid)
    ON CONFLICT (tenant_id, project_id) DO UPDATE
       SET handed_over_on = EXCLUDED.handed_over_on, warranty_notes = EXCLUDED.warranty_notes,
           notes = EXCLUDED.notes`;
}

/** A file of a project as it is kept in the object store, with the folder and the name it gets in the pack. */
export interface ProjectFile {
  folder: "documents" | "signed" | "photos";
  name: string;
  objectKey: string;
  sha256: string | null;
}

/**
 * The files of a project that go into its handover pack: the newest printed copy of its contracts, change
 * orders, invoices, credit notes and receipts (one per document and language), the signed copies that were
 * attached to its contracts, and the photos of its site days, snags and issues. At most `limit` of them.
 */
export async function projectFiles(tx: TenantTx, projectId: string, limit = 400): Promise<ProjectFile[]> {
  assertUuid(projectId, "project id");
  const rows = await tx.$queryRaw<
    { folder: string; name: string; object_key: string; sha256: string | null }[]
  >`
    WITH things AS (
      SELECT 'contract' AS kind, c.id, c.number AS name FROM app.contracts c
       WHERE c.project_id = ${projectId}::uuid
      UNION ALL
      SELECT 'change_order', o.id, c.number || '-CO-' || o.seq
        FROM app.change_orders o JOIN app.contracts c ON c.tenant_id = o.tenant_id AND c.id = o.contract_id
       WHERE o.project_id = ${projectId}::uuid
      UNION ALL
      SELECT 'invoice', i.id, i.number FROM app.invoices i
       WHERE i.project_id = ${projectId}::uuid AND i.number IS NOT NULL
      UNION ALL
      SELECT 'credit_note', n.id, n.number FROM app.credit_notes n WHERE n.project_id = ${projectId}::uuid
      UNION ALL
      SELECT 'receipt', p.id, p.receipt_number FROM app.payments p WHERE p.project_id = ${projectId}::uuid
    ), printed AS (
      SELECT DISTINCT ON (d.kind, d.entity_id, d.locale)
             'documents' AS folder, t.name || '-' || d.locale || '.pdf' AS name, d.object_key, d.sha256,
             d.created_at
        FROM app.documents d
        JOIN things t ON t.kind = d.kind AND t.id = d.entity_id
       WHERE d.status = 'ready' AND d.object_key IS NOT NULL
       ORDER BY d.kind, d.entity_id, d.locale, d.created_at DESC
    ), signed AS (
      SELECT 'signed' AS folder, c.number || '-' || a.file_name AS name, a.object_key, a.sha256, a.created_at
        FROM app.attachments a
        JOIN app.contracts c ON c.tenant_id = a.tenant_id AND c.id = a.entity_id
       WHERE a.kind = 'contract_signed_copy' AND c.project_id = ${projectId}::uuid
    ), photos AS (
      SELECT 'photos' AS folder, l.log_date::text || '-' || a.file_name AS name, a.object_key, a.sha256,
             a.created_at
        FROM app.attachments a
        JOIN app.site_logs l ON l.tenant_id = a.tenant_id AND l.id = a.entity_id
       WHERE a.kind = 'site_photo' AND l.project_id = ${projectId}::uuid
      UNION ALL
      SELECT 'photos', i.kind || '-' || i.seq || '-' || a.file_name, a.object_key, a.sha256, a.created_at
        FROM app.attachments a
        JOIN app.site_items i ON i.tenant_id = a.tenant_id AND i.id = a.entity_id
       WHERE a.kind = 'site_item_photo' AND i.project_id = ${projectId}::uuid
    )
    SELECT folder, name, object_key, sha256 FROM (
      SELECT * FROM printed UNION ALL SELECT * FROM signed UNION ALL SELECT * FROM photos
    ) f
     ORDER BY folder, created_at, name
     LIMIT ${limit}`;
  return rows.map((r) => ({
    folder: r.folder as ProjectFile["folder"],
    name: r.name,
    objectKey: r.object_key,
    sha256: r.sha256,
  }));
}
