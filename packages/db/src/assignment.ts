import {
  assignmentSchema,
  DEFAULT_ASSIGNMENT,
  matchAssignmentRule,
  type AssignmentSettings,
} from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Automatic lead assignment (PRD M1 "assignment rules", Phase 1 S5): rules by source or area first, then round robin.
 * The settings and the round-robin position are tenant settings. Only people who can work on leads take part: active
 * members whose role includes `leads.read`. Row-level security scopes everything to the tenant.
 */
export const ASSIGNMENT_KEY = "crm.assignment";
const CURSOR_KEY = "crm.assignment_cursor";

export interface LeadTaker {
  userId: string;
  name: string | null;
  email: string;
}

/** Active members who can be given leads, by name. */
export async function leadTakers(tx: TenantTx): Promise<LeadTaker[]> {
  const rows = await tx.$queryRaw<{ user_id: string; display_name: string | null; email: string }[]>`
    SELECT m.user_id, u.display_name, u.email
      FROM app.memberships m
      JOIN platform.users u ON u.id = m.user_id AND u.status = 'active'
     WHERE m.status = 'active'
       AND EXISTS (SELECT 1 FROM app.role_permissions p
                    WHERE p.tenant_id = m.tenant_id AND p.role_id = m.role_id AND p.permission = 'leads.read')
     ORDER BY lower(coalesce(u.display_name, u.email)), m.user_id`;
  return rows.map((r) => ({ userId: r.user_id, name: r.display_name, email: r.email }));
}

/** A stored value that no longer passes validation is ignored in favour of "no automatic assignment". */
export async function assignmentSettings(tx: TenantTx): Promise<AssignmentSettings> {
  const row = await tx.tenant_settings.findFirst({ where: { key: ASSIGNMENT_KEY }, select: { value: true } });
  const parsed = assignmentSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_ASSIGNMENT;
}

/** Saves the settings if everyone named in them can take leads; otherwise returns who cannot and saves nothing. */
export async function saveAssignment(
  tx: TenantTx,
  o: { tenantId: string; settings: AssignmentSettings; userId: string | null },
): Promise<{ saved: true } | { saved: false; notTakers: string[] }> {
  assertUuid(o.tenantId);
  const settings = assignmentSchema.parse(o.settings);
  const takers = new Set((await leadTakers(tx)).map((t) => t.userId));
  const named = [...settings.roundRobin, ...settings.rules.map((r) => r.userId)];
  const notTakers = [...new Set(named.filter((id) => !takers.has(id)))];
  if (notTakers.length > 0) return { saved: false, notTakers };
  await tx.tenant_settings.upsert({
    where: { tenant_id_key: { tenant_id: o.tenantId, key: ASSIGNMENT_KEY } },
    update: { value: settings },
    create: { tenant_id: o.tenantId, key: ASSIGNMENT_KEY, value: settings, created_by: o.userId },
    select: { id: true },
  });
  return { saved: true };
}

/**
 * Who a new lead without an owner goes to, or null when nothing is set up (the lead stays unassigned). A rule that
 * fits wins; otherwise the next person in the round. The round's position is locked while it is read and advanced, so
 * leads arriving at the same moment still go to different people. Someone who has since left the workspace, or lost
 * access to leads, is skipped without changing the saved settings.
 */
export async function assignLead(
  tx: TenantTx,
  tenantId: string,
  lead: { source: string; city?: string | null; locality?: string | null },
): Promise<string | null> {
  assertUuid(tenantId);
  const settings = await assignmentSettings(tx);
  if (settings.rules.length === 0 && settings.roundRobin.length === 0) return null;
  const takers = new Set((await leadTakers(tx)).map((t) => t.userId));
  const byRule = matchAssignmentRule(settings.rules, lead, takers);
  if (byRule) return byRule;
  const round = settings.roundRobin.filter((id) => takers.has(id));
  if (round.length === 0) return null;
  await tx.$executeRaw`
    INSERT INTO app.tenant_settings(tenant_id, key, value) VALUES (${tenantId}::uuid, ${CURSOR_KEY}, '0'::jsonb)
    ON CONFLICT (tenant_id, key) DO NOTHING`;
  const rows = await tx.$queryRaw<{ position: number | null }[]>`
    SELECT CASE WHEN jsonb_typeof(value) = 'number' THEN (value #>> '{}')::int END AS position
      FROM app.tenant_settings WHERE key = ${CURSOR_KEY} FOR UPDATE`;
  const position = Math.max(rows[0]?.position ?? 0, 0);
  await tx.$executeRaw`
    UPDATE app.tenant_settings SET value = to_jsonb(${(position + 1) % 1_000_000}::int) WHERE key = ${CURSOR_KEY}`;
  return round[position % round.length] ?? null;
}
