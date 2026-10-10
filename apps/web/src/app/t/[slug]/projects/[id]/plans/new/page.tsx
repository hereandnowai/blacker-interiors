import { Card, focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PlanRoomsForm } from "@/components/plan-rooms-form";
import { apiFetch, getMe } from "@/lib/api";
import type { PlanList } from "@/lib/floor-plans";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("plans"))("new.title") };
}

/**
 * A new floor plan for a project (PRD M3): its name and the rooms with their sizes, typed as the drawing states
 * them. Without rooms the plan starts blank, to be drawn.
 */
export default async function NewPlanPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const project = `/t/${slug}/projects/${id}`;
  const page = `${project}/plans/new`;
  const t = await getTranslations("plans");
  const me = await getMe(slug, page);
  if (!me.permissions.includes("plans.write")) forbidden();
  const list = await apiFetch<PlanList>(`/projects/${encodeURIComponent(id)}/floor-plans`, {
    tenant: slug,
    returnTo: page,
  });
  return (
    <>
      <PageHeader title={t("new.title")} description={t("new.intro", { project: list.project.name })} />
      <Card className="max-w-4xl">
        <PlanRoomsForm
          slug={slug}
          projectId={list.project.id}
          name=""
          rows={[]}
          roomTypes={list.roomTypes}
          lengthUnit={list.lengthUnit}
        />
      </Card>
      <p className="mt-6">
        <Link
          href={project}
          className={`rounded text-sm text-ink-soft underline underline-offset-4 ${focusRing}`}
        >
          {t("back")}
        </Link>
      </p>
    </>
  );
}
