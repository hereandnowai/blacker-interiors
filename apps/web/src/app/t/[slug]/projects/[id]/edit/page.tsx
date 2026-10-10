import { PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ProjectForm } from "@/components/project-form";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import { addressText, type ClientDetail } from "@/lib/clients";
import { propertyAddress, type ProjectDetail } from "@/lib/projects";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("projects"))("editTitle") };
}

export default async function EditProjectPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const base = `/t/${slug}/projects`;
  const returnTo = `${base}/${id}/edit`;
  const t = await getTranslations("projects");
  const tc = await getTranslations("clients");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("projects.write")) forbidden();
  const [project, tenant] = await Promise.all([
    apiFetch<ProjectDetail>(`/projects/${encodeURIComponent(id)}`, { tenant: slug, returnTo }),
    apiFetch<{ baseCurrency: string; areaUnit: string }>("/tenant", { tenant: slug, returnTo }),
  ]);
  // The client's other properties can be chosen by someone who may see the client; otherwise only the current one.
  const client = me.permissions.includes("clients.read")
    ? await rawApi<ClientDetail>(`/clients/${project.client.id}`, slug)
    : null;
  const fromClient =
    client?.status === 200
      ? (client.body as ClientDetail).propertyList.map((p) => ({
          id: p.id,
          label: p.label ?? addressText(p) ?? tc("unnamedProperty"),
        }))
      : null;
  const current = project.property
    ? [
        {
          id: project.property.id,
          label: project.property.label ?? propertyAddress(project.property) ?? tc("unnamedProperty"),
        },
      ]
    : [];
  return (
    <>
      <PageHeader title={t("editTitle")} description={project.name} />
      <ProjectForm
        slug={slug}
        client={project.client}
        properties={fromClient ?? current}
        areaUnit={project.areaUnit}
        currency={project.budgetCurrency ?? tenant.baseCurrency}
        project={project}
        cancelHref={`${base}/${project.id}`}
      />
    </>
  );
}
