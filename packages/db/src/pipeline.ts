import type { LeadStatus } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/** Lead pipeline (Phase 1 S3): the tenant's stages and lost reasons, moving a lead, and the history of its moves. */
export interface Stage {
  id: string;
  /** Set for the stages every tenant starts with; the app translates these until the tenant gives the stage a name. */
  key: string | null;
  name: string | null;
  kind: LeadStatus;
  position: number;
  /** Leads in the stage that the caller may see. */
  leads: number;
}

export interface LostReason {
  id: string;
  key: string | null;
  name: string | null;
  active: boolean;
}

export interface StageEvent {
  id: string;
  at: Date;
  from: { key: string | null; name: string | null } | null;
  to: { key: string | null; name: string | null };
  lostReason: { key: string | null; name: string | null } | null;
  by: { name: string | null; email: string } | null;
}

/**
 * The tenant's stages in board order with lead counts, and its lost reasons. A tenant that has no pipeline yet (created
 * before any lead existed) gets the default one here. `visibleToOwner` limits the counts to that user's leads.
 */
export async function getPipeline(
  tx: TenantTx,
  tenantId: string,
  visibleToOwner?: string,
): Promise<{ stages: Stage[]; lostReasons: LostReason[] }> {
  assertUuid(tenantId);
  if (visibleToOwner) assertUuid(visibleToOwner, "user id");
  await tx.$executeRaw`SELECT app.create_default_pipeline(${tenantId}::uuid)`;
  const mine = visibleToOwner ? Prisma.sql`AND l.owner_user_id = ${visibleToOwner}::uuid` : Prisma.empty;
  const stages = await tx.$queryRaw<
    { id: string; key: string | null; name: string | null; kind: string; position: number; leads: number }[]
  >`
    SELECT s.id, s.key, s.name, s.kind, s.position,
           (SELECT count(*)::int FROM app.leads l WHERE l.tenant_id = s.tenant_id AND l.stage_id = s.id ${mine}) AS leads
      FROM app.pipeline_stages s
     ORDER BY s.position`;
  const reasons = await tx.lost_reasons.findMany({
    orderBy: { position: "asc" },
    select: { id: true, key: true, name: true, active: true },
  });
  return { stages: stages.map((s) => ({ ...s, kind: s.kind as LeadStatus })), lostReasons: reasons };
}

export type MoveResult =
  "moved" | "unchanged" | "unknown_stage" | "lost_reason_required" | "unknown_lost_reason";

/**
 * Moves a lead to another stage and records who did it. Moving to a lost stage needs an active lost reason. The lead's
 * status follows the stage through the database trigger. The caller has already checked that the lead is visible.
 */
export async function moveLead(
  tx: TenantTx,
  o: { leadId: string; toStageId: string; lostReasonId?: string | null; userId: string | null },
): Promise<MoveResult> {
  assertUuid(o.leadId, "lead id");
  assertUuid(o.toStageId, "stage id");
  const stage = await tx.pipeline_stages.findUnique({
    where: { id: o.toStageId },
    select: { id: true, kind: true },
  });
  if (!stage) return "unknown_stage";
  const lead = await tx.leads.findUnique({
    where: { id: o.leadId },
    select: { tenant_id: true, stage_id: true, lost_reason_id: true },
  });
  if (!lead) throw new Error("moveLead: the lead does not exist in this tenant");
  let reason: string | null = null;
  if (stage.kind === "lost") {
    if (!o.lostReasonId) return "lost_reason_required";
    assertUuid(o.lostReasonId, "lost reason id");
    const found = await tx.lost_reasons.findFirst({
      where: { id: o.lostReasonId, active: true },
      select: { id: true },
    });
    if (!found) return "unknown_lost_reason";
    reason = found.id;
  }
  if (lead.stage_id === stage.id && lead.lost_reason_id === reason) return "unchanged";
  await tx.leads.update({
    where: { id: o.leadId },
    data: { stage_id: stage.id, lost_reason_id: reason },
    select: { id: true },
  });
  await tx.lead_stage_events.create({
    data: {
      tenant_id: lead.tenant_id,
      lead_id: o.leadId,
      from_stage_id: lead.stage_id,
      to_stage_id: stage.id,
      lost_reason_id: reason,
      created_by: o.userId,
    },
    select: { id: true },
  });
  return "moved";
}

/** Newest first. */
export async function leadStageHistory(tx: TenantTx, leadId: string): Promise<StageEvent[]> {
  assertUuid(leadId, "lead id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      created_at: Date;
      from_id: string | null;
      from_key: string | null;
      from_name: string | null;
      to_key: string | null;
      to_name: string | null;
      reason_id: string | null;
      reason_key: string | null;
      reason_name: string | null;
      by_name: string | null;
      by_email: string | null;
    }[]
  >`
    SELECT e.id, e.created_at, f.id AS from_id, f.key AS from_key, f.name AS from_name, t.key AS to_key, t.name AS to_name,
           r.id AS reason_id, r.key AS reason_key, r.name AS reason_name, u.display_name AS by_name, u.email AS by_email
      FROM app.lead_stage_events e
      JOIN app.pipeline_stages t ON t.tenant_id = e.tenant_id AND t.id = e.to_stage_id
      LEFT JOIN app.pipeline_stages f ON f.tenant_id = e.tenant_id AND f.id = e.from_stage_id
      LEFT JOIN app.lost_reasons r ON r.tenant_id = e.tenant_id AND r.id = e.lost_reason_id
      LEFT JOIN platform.users u ON u.id = e.created_by
     WHERE e.lead_id = ${leadId}::uuid
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT 200`;
  return rows.map((r) => ({
    id: r.id,
    at: r.created_at,
    from: r.from_id ? { key: r.from_key, name: r.from_name } : null,
    to: { key: r.to_key, name: r.to_name },
    lostReason: r.reason_id ? { key: r.reason_key, name: r.reason_name } : null,
    by: r.by_email ? { name: r.by_name, email: r.by_email } : null,
  }));
}
