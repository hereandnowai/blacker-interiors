import { createHash } from "node:crypto";
import type { Db } from "@designos/db";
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
