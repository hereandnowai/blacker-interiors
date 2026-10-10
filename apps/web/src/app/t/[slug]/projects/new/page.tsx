import { PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ProjectForm } from "@/components/project-form";
import { apiFetch, getMe } from "@/lib/api";
import { addressText, type ClientDetail } from "@/lib/clients";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("projects"))("newTitle") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A new project is started from its client (`?client=<id>`), so the client and its properties are known. */
export default async function NewProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ client?: string }>;
}) {
  const { slug } = await params;
  const clientId = (await searchParams).client ?? "";
  if (!UUID.test(clientId)) notFound();
  const returnTo = `/t/${slug}/projects/new?client=${clientId}`;
  const t = await getTranslations("projects");
  const tc = await getTranslations("clients");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("projects.write") || !me.permissions.includes("clients.read")) forbidden();
  const [client, tenant] = await Promise.all([
    apiFetch<ClientDetail>(`/clients/${clientId}`, { tenant: slug, returnTo }),
    apiFetch<{ baseCurrency: string; areaUnit: string }>("/tenant", { tenant: slug, returnTo }),
  ]);
  return (
    <>
      <PageHeader title={t("newTitle")} description={client.name} />
      <ProjectForm
        slug={slug}
        client={client}
        properties={client.propertyList.map((p) => ({
          id: p.id,
          label: p.label ?? addressText(p) ?? tc("unnamedProperty"),
        }))}
        areaUnit={tenant.areaUnit}
        currency={tenant.baseCurrency}
        cancelHref={`/t/${slug}/clients/${client.id}`}
      />
    </>
  );
}
