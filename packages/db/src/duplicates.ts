import type { LeadStatus } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Duplicate leads (PRD M1, Q23): two leads are possible duplicates when they share a phone number (stored in E.164) or
 * an e-mail address (stored in lower case). Detection looks across the whole tenant on purpose, also at leads the
 * caller may not open: the point is to stop two people chasing the same enquiry. The caller decides how much of a lead
 * it may not open is shown.
 */
export interface DuplicateLead {
  id: string;
  name: string;
  matchedOn: "phone" | "email" | "both";
  stage: { key: string | null; name: string | null; kind: LeadStatus };
  owner: { userId: string; name: string | null; email: string } | null;
  createdAt: Date;
}

/** Other leads with the same phone or e-mail as this lead, newest first. Empty when the lead has neither. */
export async function findDuplicateLeads(tx: TenantTx, leadId: string): Promise<DuplicateLead[]> {
  assertUuid(leadId, "lead id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      name: string;
      same_phone: boolean;
      same_email: boolean;
      stage_key: string | null;
      stage_name: string | null;
      stage_kind: string;
      owner_user_id: string | null;
      owner_name: string | null;
      owner_email: string | null;
      created_at: Date;
    }[]
  >`
    SELECT d.id, d.name,
           coalesce(d.phone = l.phone, false) AS same_phone, coalesce(d.email = l.email, false) AS same_email,
           s.key AS stage_key, s.name AS stage_name, s.kind AS stage_kind,
           d.owner_user_id, u.display_name AS owner_name, u.email AS owner_email, d.created_at
      FROM app.leads l
      JOIN app.leads d ON d.tenant_id = l.tenant_id AND d.id <> l.id
                      AND (d.phone = l.phone OR d.email = l.email)
      JOIN app.pipeline_stages s ON s.tenant_id = d.tenant_id AND s.id = d.stage_id
      LEFT JOIN platform.users u ON u.id = d.owner_user_id
     WHERE l.id = ${leadId}::uuid
     ORDER BY d.created_at DESC, d.id DESC
     LIMIT 20`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    matchedOn: r.same_phone && r.same_email ? "both" : r.same_phone ? "phone" : "email",
    stage: { key: r.stage_key, name: r.stage_name, kind: r.stage_kind as LeadStatus },
    owner:
      r.owner_user_id && r.owner_email
        ? { userId: r.owner_user_id, name: r.owner_name, email: r.owner_email }
        : null,
    createdAt: r.created_at,
  }));
}

export type MergeResult = "merged" | "same_lead" | "not_found";

/**
 * Merges `sourceId` into `targetId` and removes the source. The target keeps its own stage, owner and every field it
 * already has; fields it lacks are filled from the source, the notes of both are kept, and all activities and stage
 * history move over. The first-response time becomes the earlier of the two. Returns the removed lead as it was, for
 * the audit trail. The caller has checked that both leads are visible and that the user may remove a lead.
 */
export async function mergeLeads(
  tx: TenantTx,
  o: { targetId: string; sourceId: string },
): Promise<{ result: MergeResult; removed?: Record<string, unknown> }> {
  assertUuid(o.targetId, "lead id");
  assertUuid(o.sourceId, "lead id");
  if (o.targetId === o.sourceId) return { result: "same_lead" };
  // Lock both rows in a fixed order so two merges of the same pair cannot deadlock.
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.leads WHERE id IN (${o.targetId}::uuid, ${o.sourceId}::uuid) ORDER BY id FOR UPDATE`;
  if (locked.length !== 2) return { result: "not_found" };
  const [removed] = await tx.$queryRaw<Record<string, unknown>[]>`
    SELECT to_jsonb(s) - 'search' AS lead FROM app.leads s WHERE s.id = ${o.sourceId}::uuid`;
  await tx.$executeRaw`
    UPDATE app.leads t
       SET phone = coalesce(t.phone, s.phone),
           email = coalesce(t.email, s.email),
           property_type = coalesce(t.property_type, s.property_type),
           configuration = coalesce(t.configuration, s.configuration),
           locality = coalesce(t.locality, s.locality),
           city = coalesce(t.city, s.city),
           budget_min_minor = CASE WHEN t.budget_currency IS NULL THEN s.budget_min_minor ELSE t.budget_min_minor END,
           budget_max_minor = CASE WHEN t.budget_currency IS NULL THEN s.budget_max_minor ELSE t.budget_max_minor END,
           budget_currency = coalesce(t.budget_currency, s.budget_currency),
           notes = nullif(left(concat_ws(E'\n\n', nullif(t.notes, ''), nullif(s.notes, '')), 5000), ''),
           owner_user_id = coalesce(t.owner_user_id, s.owner_user_id),
           first_response_at = least(t.first_response_at, s.first_response_at),
           first_response_due_at = coalesce(t.first_response_due_at, s.first_response_due_at)
      FROM app.leads s
     WHERE t.id = ${o.targetId}::uuid AND s.id = ${o.sourceId}::uuid`;
  await tx.$executeRaw`
    UPDATE app.activities SET lead_id = ${o.targetId}::uuid WHERE lead_id = ${o.sourceId}::uuid`;
  await tx.$executeRaw`
    UPDATE app.lead_stage_events SET lead_id = ${o.targetId}::uuid WHERE lead_id = ${o.sourceId}::uuid`;
  await tx.$executeRaw`DELETE FROM app.leads WHERE id = ${o.sourceId}::uuid`;
  return { result: "merged", removed: (removed?.lead ?? {}) as Record<string, unknown> };
}
