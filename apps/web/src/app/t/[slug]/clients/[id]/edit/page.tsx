import { PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ClientForm } from "@/components/client-form";
import { apiFetch, getMe } from "@/lib/api";
import type { ClientDetail } from "@/lib/clients";
import { clientFormProps } from "../../form-data";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("clients"))("editTitle") };
}

export default async function EditClientPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const base = `/t/${slug}/clients`;
  const returnTo = `${base}/${id}/edit`;
  const t = await getTranslations("clients");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("clients.write")) forbidden();
  const client = await apiFetch<ClientDetail>(`/clients/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo,
  });
  return (
    <>
      <PageHeader title={t("editTitle")} description={client.name} />
      <ClientForm {...await clientFormProps(slug, returnTo, client)} cancelHref={`${base}/${client.id}`} />
    </>
  );
}
