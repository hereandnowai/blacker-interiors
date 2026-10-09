import "server-only";
import { LEAD_PROPERTY_TYPES, LEAD_SOURCES, LEAD_STATUSES } from "@designos/config";
import { minorToInput } from "@designos/i18n";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import type { LeadFormProps } from "@/components/lead-form";
import { memberLabel, type Lead, type Member } from "@/lib/leads";

/** Everything the lead form needs besides the lead itself: the currency, the option lists, and who it may be assigned to. */
export async function leadFormProps(
  slug: string,
  returnTo: string,
  lead?: Lead,
): Promise<Omit<LeadFormProps, "cancelHref">> {
  const me = await getMe(slug, returnTo);
  const tenant = await apiFetch<{ baseCurrency: string }>("/tenant", { tenant: slug, returnTo });
  const currency = lead?.budgetCurrency ?? tenant.baseCurrency;
  let members: LeadFormProps["members"];
  if (me.permissions.includes("leads.assign")) {
    const result = await rawApi<{ items: Member[] }>("/members", slug);
    const items = result?.status === 200 ? (result.body as { items: Member[] }).items : [];
    members = items.map((m) => ({ userId: m.userId, label: memberLabel(m) }));
  }
  const amount = (minor: number | null | undefined): string =>
    minor === null || minor === undefined ? "" : minorToInput(minor, currency);
  return {
    slug,
    ...(lead ? { id: lead.id, statuses: LEAD_STATUSES } : {}),
    currency,
    sources: LEAD_SOURCES,
    propertyTypes: LEAD_PROPERTY_TYPES,
    ...(members ? { members } : {}),
    initial: {
      name: lead?.name ?? "",
      phone: lead?.phone ?? "",
      email: lead?.email ?? "",
      source: lead?.source ?? "other",
      propertyType: lead?.propertyType ?? "",
      configuration: lead?.configuration ?? "",
      locality: lead?.locality ?? "",
      city: lead?.city ?? "",
      budgetMin: amount(lead?.budgetMinMinor),
      budgetMax: amount(lead?.budgetMaxMinor),
      notes: lead?.notes ?? "",
      ownerUserId: lead?.owner?.userId ?? "",
      status: lead?.status ?? "open",
    },
  };
}
