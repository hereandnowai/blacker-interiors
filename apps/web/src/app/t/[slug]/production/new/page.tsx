import { buttonClass, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ProductionForm } from "@/components/production-form";
import { apiFetch, getMe } from "@/lib/api";
import type { ProductionOptions } from "@/lib/production";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("production"))("newTitle") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A new production order. It belongs to a project, so the project is chosen first (or comes with the address,
 * from the project's own page); the form then offers that project's signed contracts and their payment lines.
 */
export default async function NewProductionPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ project?: string }>;
}) {
  const { slug } = await params;
  const asked = (await searchParams).project ?? "";
  const base = `/t/${slug}/production`;
  const returnTo = `${base}/new`;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("production.manage")) forbidden();
  const t = await getTranslations("production");
  const { items: projects } = me.permissions.includes("projects.read")
    ? await apiFetch<{ items: { id: string; name: string }[] }>("/projects?limit=100", {
        tenant: slug,
        returnTo,
      })
    : { items: [] };
  const project = UUID.test(asked) ? projects.find((p) => p.id === asked) : undefined;
  const options = project
    ? await apiFetch<ProductionOptions>(`/production-orders/options?projectId=${project.id}`, {
        tenant: slug,
        returnTo,
      })
    : null;
  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={t("newTitle")} description={project ? project.name : t("newIntro")} />
      {project && options ? (
        <ProductionForm slug={slug} projectId={project.id} options={options} />
      ) : projects.length === 0 ? (
        <p className="max-w-3xl text-muted">{t("noProjects")}</p>
      ) : (
        <form method="get" className="flex max-w-3xl flex-wrap items-end gap-3">
          <Field label={t("fields.project")} htmlFor="production-project">
            <select id="production-project" name="project" required defaultValue="" className={inputClass}>
              <option value="" disabled>
                {t("fields.chooseProject")}
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={buttonClass("primary")}>
            {t("continue")}
          </button>
        </form>
      )}
    </>
  );
}
