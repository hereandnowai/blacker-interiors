import { PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LeadForm } from "@/components/lead-form";
import { apiFetch, getMe } from "@/lib/api";
import type { Lead } from "@/lib/leads";
import { leadFormProps } from "../../form-data";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leads"))("editTitle") };
}

export default async function EditLeadPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const detail = `/t/${slug}/leads/${id}`;
  const returnTo = `${detail}/edit`;
  const t = await getTranslations("leads");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("leads.write")) forbidden();
  const lead = await apiFetch<Lead>(`/leads/${encodeURIComponent(id)}`, { tenant: slug, returnTo });
  return (
    <>
      <PageHeader title={t("editTitle")} description={lead.name} />
      <LeadForm {...await leadFormProps(slug, returnTo, lead)} cancelHref={detail} />
    </>
  );
}
