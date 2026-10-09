import { createHash } from "node:crypto";
import { raiseReminders, runLeadImport, type Db, type LeadImportRun } from "@designos/db";
import type { JobData } from "./jobs.js";

export interface Deps {
  db: Db;
}

export interface NoopResult {
  ok: true;
  note: string | null;
}

export interface AuditExportResult {
  tenantId: string;
  count: number;
  /** SHA-256 over `id|created_at|action` lines in id order, so exports are verifiable and repeatable. */
  checksum: string;
}

export function noop(data: JobData<"noop">): Promise<NoopResult> {
  return Promise.resolve({ ok: true, note: data.note ?? null });
}

/** Tenant context is re-established from the payload: `withTenant` pins RLS for this transaction only. */
export async function auditExport(deps: Deps, data: JobData<"audit-export">): Promise<AuditExportResult> {
  const rows = await deps.db.withTenant(data.tenantId, (tx) =>
    tx.audit_events.findMany({
      where: {
        ...(data.from || data.to
          ? {
              created_at: {
                ...(data.from ? { gte: new Date(data.from) } : {}),
                ...(data.to ? { lte: new Date(data.to) } : {}),
              },
            }
          : {}),
      },
      orderBy: { id: "asc" },
      take: data.limit,
      select: { id: true, created_at: true, action: true },
    }),
  );
  const hash = createHash("sha256");
  for (const r of rows) hash.update(`${r.id}|${r.created_at.toISOString()}|${r.action}\n`);
  return { tenantId: data.tenantId, count: rows.length, checksum: hash.digest("hex") };
}

export interface CrmRemindersResult {
  /** Workspaces looked at (trial and active ones). */
  tenants: number;
  followUps: number;
  firstResponses: number;
}

/**
 * One sweep over every live workspace. Each workspace is handled in its own tenant-scoped transaction, so a failure in
 * one does not undo or block the others; the job then fails as a whole and the retry picks up only what is left,
 * because a reminder that was raised is stamped and never raised twice.
 */
export async function crmReminders(deps: Deps, data: JobData<"crm-reminders">): Promise<CrmRemindersResult> {
  const tenants = await deps.db.asPlatform("crm reminders: list live workspaces", (tx) =>
    tx.tenants.findMany({ where: { status: { in: ["trial", "active"] } }, select: { id: true } }),
  );
  const result: CrmRemindersResult = { tenants: tenants.length, followUps: 0, firstResponses: 0 };
  const failed: string[] = [];
  for (const tenant of tenants) {
    try {
      const raised = await deps.db.withTenant(tenant.id, (tx) =>
        raiseReminders(tx, { followUpLeadMinutes: data.followUpLeadMinutes }),
      );
      result.followUps += raised.followUps;
      result.firstResponses += raised.firstResponses;
    } catch {
      failed.push(tenant.id);
    }
  }
  if (failed.length > 0) throw new Error(`crm-reminders failed for ${String(failed.length)} workspace(s)`);
  return result;
}

/**
 * Runs a CSV import. The work and its progress live in `@designos/db`; a retry continues where the last attempt
 * stopped, and the last attempt marks the import as failed so that the user is not left watching "running" for ever.
 */
export function leadImport(
  deps: Deps,
  data: JobData<"lead-import">,
  meta: { lastAttempt: boolean },
): Promise<LeadImportRun> {
  return runLeadImport(deps.db, {
    tenantId: data.tenantId,
    importId: data.importId,
    lastAttempt: meta.lastAttempt,
  });
}
