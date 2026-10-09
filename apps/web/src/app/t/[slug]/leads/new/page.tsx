import { PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LeadForm } from "@/components/lead-form";
import { getMe } from "@/lib/api";
import { leadFormProps } from "../form-data";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leads"))("newTitle") };
}

export default async function NewLeadPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const base = `/t/${slug}/leads`;
  const t = await getTranslations("leads");
  const me = await getMe(slug, `${base}/new`);
  if (!me.permissions.includes("leads.write")) forbidden();
  return (
    <>
      <PageHeader title={t("newTitle")} />
      <LeadForm {...await leadFormProps(slug, `${base}/new`)} cancelHref={base} />
    </>
  );
}
