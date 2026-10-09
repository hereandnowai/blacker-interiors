import type { LeadPropertyType, LeadSource } from "@designos/config";
import { assignLead } from "./assignment.js";
import { assertUuid, type Db, type TenantTx } from "./client.js";
import { getPipeline } from "./pipeline.js";

/**
 * CSV imports of leads (Phase 1 S6). The API checks the file and stores every row; `runLeadImport` (called by the
 * worker) creates the leads from the valid rows in batches, each batch in its own tenant-scoped transaction together
 * with the progress counter, so that a retry after a failure continues exactly where the last batch ended.
 */
export type LeadImportStatus = "preview" | "queued" | "running" | "done" | "failed";

export interface ImportedLead {
  name: string;
  phone: string | null;
  email: string | null;
  source: LeadSource;
  propertyType: LeadPropertyType | null;
  configuration: string | null;
  locality: string | null;
  city: string | null;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  notes: string | null;
}

export interface LeadImportRow {
  line: number;
  lead: ImportedLead | null;
  errors: string[];
  raw?: Record<string, string>;
}

export interface LeadImportSummary {
  id: string;
  filename: string;
  status: LeadImportStatus;
  totalRows: number;
  validRows: number;
  processedRows: number;
  createdCount: number;
  ignoredColumns: string[];
  failure: string | null;
  by: { name: string | null; email: string } | null;
  createdAt: Date;
  finishedAt: Date | null;
}

interface RawSummary {
  id: string;
  filename: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  processed_rows: number;
  created_count: number;
  ignored_columns: string[];
  failure: string | null;
  by_name: string | null;
  by_email: string | null;
  created_at: Date;
  finished_at: Date | null;
}

const toSummary = (r: RawSummary): LeadImportSummary => ({
  id: r.id,
  filename: r.filename,
  status: r.status as LeadImportStatus,
  totalRows: r.total_rows,
  validRows: r.valid_rows,
  processedRows: r.processed_rows,
  createdCount: r.created_count,
  ignoredColumns: r.ignored_columns,
  failure: r.failure,
  by: r.by_email ? { name: r.by_name, email: r.by_email } : null,
  createdAt: r.created_at,
  finishedAt: r.finished_at,
});

export async function createLeadImport(
  tx: TenantTx,
  o: {
    tenantId: string;
    filename: string;
    rows: LeadImportRow[];
    ignoredColumns: string[];
    userId: string | null;
  },
): Promise<string> {
  assertUuid(o.tenantId);
  const row = await tx.lead_imports.create({
    data: {
      tenant_id: o.tenantId,
      filename: o.filename,
      total_rows: o.rows.length,
      valid_rows: o.rows.filter((r) => r.lead !== null).length,
      rows: o.rows as never,
      ignored_columns: o.ignoredColumns,
      created_by: o.userId,
    },
    select: { id: true },
  });
  return row.id;
}

/** Newest first, without the rows themselves. `id` narrows it to one import. */
export async function listLeadImports(tx: TenantTx, id?: string): Promise<LeadImportSummary[]> {
  if (id) assertUuid(id, "import id");
  const rows = await tx.$queryRaw<RawSummary[]>`
    SELECT i.id, i.filename, i.status, i.total_rows, i.valid_rows, i.processed_rows, i.created_count,
           i.ignored_columns, i.failure, u.display_name AS by_name, u.email AS by_email, i.created_at, i.finished_at
      FROM app.lead_imports i
      LEFT JOIN platform.users u ON u.id = i.created_by
     WHERE ${id ?? null}::uuid IS NULL OR i.id = ${id ?? null}::uuid
     ORDER BY i.created_at DESC, i.id DESC
     LIMIT 20`;
  return rows.map(toSummary);
}

/** The first rows of an import (for the preview) and its rows with errors (for the report), both capped. */
export async function leadImportRows(
  tx: TenantTx,
  id: string,
  limits: { preview: number; errors: number },
): Promise<{ preview: LeadImportRow[]; errors: LeadImportRow[] }> {
  assertUuid(id, "import id");
  const rows = await tx.$queryRaw<{ preview: LeadImportRow[] | null; errors: LeadImportRow[] | null }[]>`
    SELECT (SELECT jsonb_agg(r.row ORDER BY r.n) FROM jsonb_array_elements(i.rows) WITH ORDINALITY AS r(row, n)
             WHERE r.n <= ${limits.preview}) AS preview,
           (SELECT jsonb_agg(e.row ORDER BY e.n)
              FROM (SELECT r.row, r.n FROM jsonb_array_elements(i.rows) WITH ORDINALITY AS r(row, n)
                     WHERE jsonb_array_length(r.row->'errors') > 0 ORDER BY r.n LIMIT ${limits.errors}) e) AS errors
      FROM app.lead_imports i WHERE i.id = ${id}::uuid`;
  return { preview: rows[0]?.preview ?? [], errors: rows[0]?.errors ?? [] };
}

/** Moves a previewed import with at least one valid row to "queued". False when it is not in that state. */
export async function queueLeadImport(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "import id");
  const changed = await tx.$executeRaw`
    UPDATE app.lead_imports SET status = 'queued' WHERE id = ${id}::uuid AND status = 'preview' AND valid_rows > 0`;
  return changed === 1;
}

export interface LeadImportRun {
  status: LeadImportStatus | "not_found";
  createdCount: number;
}

/**
 * Creates the leads of a queued import. Safe to call again after a failure or a crash: each batch commits together
 * with `processed_rows`, and an import that is already done (or was never queued) is left alone. Imported leads start
 * in the first open stage, are assigned by the workspace's rules, and carry no first-response timer: they are old
 * enquiries, not new ones. `lastAttempt` marks the import as failed when this run fails too.
 */
export async function runLeadImport(
  db: Pick<Db, "withTenant">,
  o: { tenantId: string; importId: string; batchSize?: number; lastAttempt?: boolean },
): Promise<LeadImportRun> {
  assertUuid(o.tenantId);
  assertUuid(o.importId, "import id");
  const size = Math.min(Math.max(o.batchSize ?? 200, 1), 1_000);
  try {
    for (;;) {
      const step = await db.withTenant(o.tenantId, async (tx) => {
        const [current] = await tx.$queryRaw<
          {
            status: string;
            processed_rows: number;
            total_rows: number;
            created_count: number;
            created_by: string | null;
            batch: LeadImportRow[] | null;
          }[]
        >`
          SELECT i.status, i.processed_rows, i.total_rows, i.created_count, i.created_by,
                 (SELECT jsonb_agg(r.row ORDER BY r.n) FROM jsonb_array_elements(i.rows) WITH ORDINALITY AS r(row, n)
                   WHERE r.n > i.processed_rows AND r.n <= i.processed_rows + ${size}) AS batch
            FROM app.lead_imports i WHERE i.id = ${o.importId}::uuid FOR UPDATE`;
        if (!current) return { status: "not_found" as const, createdCount: 0, more: false };
        if (current.status !== "queued" && current.status !== "running") {
          return {
            status: current.status as LeadImportStatus,
            createdCount: current.created_count,
            more: false,
          };
        }
        const batch = current.batch ?? [];
        const stage = (await getPipeline(tx, o.tenantId)).stages.find((s) => s.kind === "open");
        if (!stage) throw new Error("The pipeline has no open stage");
        const tenant = await tx.tenants.findUnique({
          where: { id: o.tenantId },
          select: { base_currency: true },
        });
        let created = 0;
        for (const row of batch) {
          const lead = row.lead;
          if (!lead) continue;
          const hasBudget = lead.budgetMinMinor !== null || lead.budgetMaxMinor !== null;
          await tx.leads.create({
            data: {
              tenant_id: o.tenantId,
              stage_id: stage.id,
              name: lead.name,
              phone: lead.phone,
              email: lead.email,
              source: lead.source,
              property_type: lead.propertyType,
              configuration: lead.configuration,
              locality: lead.locality,
              city: lead.city,
              budget_min_minor: lead.budgetMinMinor,
              budget_max_minor: lead.budgetMaxMinor,
              budget_currency: hasBudget ? (tenant?.base_currency.trim() ?? null) : null,
              notes: lead.notes,
              owner_user_id: await assignLead(tx, o.tenantId, lead),
              created_by: current.created_by,
            },
            select: { id: true },
          });
          created += 1;
        }
        const processed = current.processed_rows + batch.length;
        const finished = processed >= current.total_rows;
        await tx.$executeRaw`
          UPDATE app.lead_imports
             SET status = ${finished ? "done" : "running"}, processed_rows = ${processed},
                 created_count = created_count + ${created}, failure = NULL,
                 started_at = coalesce(started_at, now()), finished_at = ${finished ? new Date() : null}
           WHERE id = ${o.importId}::uuid`;
        if (finished) {
          await tx.audit_events.create({
            data: {
              tenant_id: o.tenantId,
              actor_user_id: current.created_by,
              actor_kind: "system",
              action: "system.lead_import.done",
              entity_type: "lead_import",
              entity_id: o.importId,
              after: { created: current.created_count + created, rows: current.total_rows },
            },
          });
        }
        return {
          status: (finished ? "done" : "running") as LeadImportStatus,
          createdCount: current.created_count + created,
          more: !finished,
        };
      });
      if (!step.more) return { status: step.status, createdCount: step.createdCount };
    }
  } catch (err) {
    // The failed batch rolled back; what was committed before it stays. Say why, and give up only on the last try.
    const failure = (err as Error).message.slice(0, 500);
    await db
      .withTenant(o.tenantId, (tx) =>
        o.lastAttempt
          ? tx.$executeRaw`UPDATE app.lead_imports SET status = 'failed', failure = ${failure}, finished_at = now()
                            WHERE id = ${o.importId}::uuid AND status IN ('queued','running')`
          : tx.$executeRaw`UPDATE app.lead_imports SET failure = ${failure}
                            WHERE id = ${o.importId}::uuid AND status IN ('queued','running')`,
      )
      .catch(() => undefined);
    throw err;
  }
}
