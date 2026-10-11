import { INTAKE_ABANDONED_DAYS, intakeUploadKey } from "@designos/config";
import { deleteAbandonedIntakes, findAbandonedIntakes } from "@designos/db";
import type { Deps } from "./processors.js";

export interface IntakeSweepResult {
  tenants: number;
  removed: number;
  /** Set when this worker has no object store: nothing is removed, because the files could not be. */
  skipped?: "no_storage";
}

const BATCH = 200;

/**
 * Removes what visitors of the public plan page left unfinished (Phase 3 S14): a visit that did not end as a
 * lead, once nobody can come back to it, with the plan that was sent (as sent, as worked on, and covered). A
 * finished visit is never touched here: it belongs to its lead. The files go first and the rows after, so a run
 * that stops half-way leaves rows the next run finds, never files nobody knows of. Like the other sweeps, a
 * failure in one workspace does not stop the others.
 */
export async function intakeSweep(deps: Deps): Promise<IntakeSweepResult> {
  const storage = deps.storage;
  if (!storage) return { tenants: 0, removed: 0, skipped: "no_storage" };
  const tenants = await deps.db.asPlatform("intake sweep: list live workspaces", (tx) =>
    tx.tenants.findMany({ where: { status: { in: ["trial", "active"] } }, select: { id: true } }),
  );
  const result: IntakeSweepResult = { tenants: tenants.length, removed: 0 };
  const failed: string[] = [];
  for (const tenant of tenants) {
    try {
      const old = await deps.db.withTenant(tenant.id, (tx) =>
        findAbandonedIntakes(tx, { days: INTAKE_ABANDONED_DAYS, limit: BATCH }),
      );
      if (old.length === 0) continue;
      for (const visit of old) {
        // The upload is kept under the visit whichever kind of picture it was; a key that is not there is no error.
        const keys = new Set([
          ...visit.keys,
          intakeUploadKey(tenant.id, visit.id, "image/png"),
          intakeUploadKey(tenant.id, visit.id, "image/jpeg"),
        ]);
        for (const key of keys) await storage.delete(key);
      }
      result.removed += await deps.db.withTenant(tenant.id, async (tx) => {
        const removed = await deleteAbandonedIntakes(tx, {
          ids: old.map((visit) => visit.id),
          days: INTAKE_ABANDONED_DAYS,
        });
        if (removed > 0)
          await tx.audit_events.create({
            data: {
              tenant_id: tenant.id,
              actor_kind: "system",
              action: "system.plan_intake.abandoned_removed",
              entity_type: "plan_intake",
              // How many, never whose: an unfinished visit has no name.
              after: { visits: removed, olderThanDays: INTAKE_ABANDONED_DAYS },
            },
          });
        return removed;
      });
    } catch {
      failed.push(tenant.id);
    }
  }
  if (failed.length > 0) throw new Error(`intake-sweep failed for ${String(failed.length)} workspace(s)`);
  return result;
}
