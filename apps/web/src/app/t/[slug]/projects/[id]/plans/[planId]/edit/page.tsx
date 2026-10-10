import { focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PlanEditor } from "@/components/plan-editor";
import { apiFetch, getMe } from "@/lib/api";
import type { PlanView } from "@/lib/floor-plans";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("planEditor"))("title") };
}

/** The 2D editor of a floor plan (PRD M3; Phase 3 S4), for whoever may change the plan. */
export default async function PlanEditPage({
  params,
}: {
  params: Promise<{ slug: string; id: string; planId: string }>;
}) {
  const { slug, id, planId } = await params;
  const back = `/t/${slug}/projects/${id}/plans/${planId}`;
  const page = `${back}/edit`;
  const t = await getTranslations("planEditor");
  const me = await getMe(slug, page);
  if (!me.permissions.includes("plans.write")) forbidden();
  const plan = await apiFetch<PlanView>(`/floor-plans/${encodeURIComponent(planId)}`, {
    tenant: slug,
    returnTo: page,
  });
  if (!plan.actions.includes("edit")) forbidden();
  return (
    <>
      <PageHeader title={t("title")} description={t("intro", { name: plan.name })} />
      <PlanEditor
        key={plan.updatedAt}
        slug={slug}
        projectId={plan.project.id}
        planId={plan.id}
        name={plan.name}
        data={plan.data}
        pictureUrl={plan.picture ? `${back}/picture?v=${encodeURIComponent(plan.picture.id)}` : null}
        lengthUnit={plan.lengthUnit}
        areaUnit={plan.areaUnit}
      />
      <p className="mt-6">
        <Link
          href={back}
          className={`rounded text-sm text-ink-soft underline underline-offset-4 ${focusRing}`}
        >
          {t("back")}
        </Link>
      </p>
    </>
  );
}
