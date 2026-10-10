import type { ClientKind } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * Turning a won lead into a client, a property and a project (PRD M2, Phase 1 S8, the phase's exit criterion). All of
 * it happens in the caller's transaction: either everything exists afterwards or nothing changed.
 */
export type ConversionResult =
  | { ok: true; clientId: string; propertyId: string | null; projectId: string }
  | { ok: false; reason: "not_found" | "not_won" | "already_converted"; projectId?: string };

/**
 * - Client: the existing one named by `existingClientId` (the caller has checked that the user may use it), or a new
 *   one made from the lead's name, phone and e-mail, looked after by the lead's owner.
 * - Property: made from the lead's locality, city, type and configuration when the lead says where the place is (or
 *   at least which configuration it has); otherwise none.
 * - Project: carries the lead's budget band and notes (as the scope) and remembers the lead it came from.
 * - Team: the lead's owner leads the project; whoever converts is on it too.
 * - History: the lead's activities are shared with the project, so both pages show them.
 * The lead itself stays where it is, in its won stage.
 */
export async function convertLead(
  tx: TenantTx,
  o: {
    tenantId: string;
    leadId: string;
    userId: string;
    projectName: string;
    existingClientId?: string | null;
    clientKind?: ClientKind;
  },
): Promise<ConversionResult> {
  assertUuid(o.tenantId);
  assertUuid(o.leadId, "lead id");
  assertUuid(o.userId, "user id");
  if (o.existingClientId) assertUuid(o.existingClientId, "client id");
  // The lead is locked for the whole conversion, so two people pressing "Convert" at once produce one project.
  const [lead] = await tx.$queryRaw<
    {
      name: string;
      phone: string | null;
      email: string | null;
      property_type: string | null;
      configuration: string | null;
      locality: string | null;
      city: string | null;
      budget_min_minor: bigint | null;
      budget_max_minor: bigint | null;
      budget_currency: string | null;
      notes: string | null;
      owner_user_id: string | null;
      status: string;
    }[]
  >`
    SELECT name, phone, email, property_type, configuration, locality, city, budget_min_minor, budget_max_minor,
           budget_currency, notes, owner_user_id, status
      FROM app.leads WHERE id = ${o.leadId}::uuid FOR UPDATE`;
  if (!lead) return { ok: false, reason: "not_found" };
  if (lead.status !== "won") return { ok: false, reason: "not_won" };
  const existing = await tx.projects.findFirst({ where: { source_lead_id: o.leadId }, select: { id: true } });
  if (existing) return { ok: false, reason: "already_converted", projectId: existing.id };

  const clientId =
    o.existingClientId ??
    (
      await tx.clients.create({
        data: {
          tenant_id: o.tenantId,
          kind: o.clientKind ?? "individual",
          name: lead.name,
          phone: lead.phone,
          email: lead.email,
          owner_user_id: lead.owner_user_id ?? o.userId,
          source_lead_id: o.leadId,
          created_by: o.userId,
        },
        select: { id: true },
      })
    ).id;

  let propertyId: string | null = null;
  const hasPlace = lead.locality !== null || lead.city !== null;
  if (hasPlace || lead.configuration !== null) {
    const tenant = await tx.tenants.findUnique({ where: { id: o.tenantId }, select: { region: true } });
    propertyId = (
      await tx.properties.create({
        data: {
          tenant_id: o.tenantId,
          client_id: clientId,
          // Without a place the configuration is all that names the property ("3BHK").
          label: hasPlace ? null : lead.configuration,
          property_type: lead.property_type,
          configuration: lead.configuration,
          locality: lead.locality,
          city: lead.city,
          country: hasPlace ? (tenant?.region.trim() ?? null) : null,
          created_by: o.userId,
        },
        select: { id: true },
      })
    ).id;
  }

  const project = await tx.projects.create({
    data: {
      tenant_id: o.tenantId,
      name: o.projectName,
      client_id: clientId,
      property_id: propertyId,
      budget_min_minor: lead.budget_min_minor,
      budget_max_minor: lead.budget_max_minor,
      budget_currency: lead.budget_currency,
      scope: lead.notes,
      source_lead_id: o.leadId,
      created_by: o.userId,
    },
    select: { id: true },
  });
  const leader = lead.owner_user_id ?? o.userId;
  for (const [userId, role] of [
    [leader, "lead"],
    [o.userId, "member"],
  ] as const) {
    if (role === "member" && userId === leader) continue;
    await tx.project_members.create({
      data: { tenant_id: o.tenantId, project_id: project.id, user_id: userId, role, created_by: o.userId },
      select: { id: true },
    });
  }
  await tx.$executeRaw`
    UPDATE app.activities SET project_id = ${project.id}::uuid
     WHERE lead_id = ${o.leadId}::uuid AND project_id IS NULL`;
  return { ok: true, clientId, propertyId, projectId: project.id };
}
