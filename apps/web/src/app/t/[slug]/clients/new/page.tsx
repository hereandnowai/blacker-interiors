import { PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ClientForm } from "@/components/client-form";
import { getMe } from "@/lib/api";
import { clientFormProps } from "../form-data";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("clients"))("newTitle") };
}

export default async function NewClientPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const base = `/t/${slug}/clients`;
  const t = await getTranslations("clients");
  const me = await getMe(slug, `${base}/new`);
  if (!me.permissions.includes("clients.write")) forbidden();
  return (
    <>
      <PageHeader title={t("newTitle")} />
      <ClientForm {...await clientFormProps(slug, `${base}/new`)} cancelHref={base} />
    </>
  );
}
