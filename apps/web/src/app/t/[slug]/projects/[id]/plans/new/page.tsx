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
 * them. Without rooms the plan starts blank, to be drawn. For a client who came through the public plan page
 * the list starts with the rooms they gave, for a person to check.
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
  // What this project's client gave on the public plan page, if it began as such a lead: the list starts there.
  const visit = list.visit ?? null;
  return (
    <>
      <PageHeader title={t("new.title")} description={t("new.intro", { project: list.project.name })} />
      <Card className="flex max-w-4xl flex-col gap-4">
        {visit ? (
          <section
            aria-labelledby="plan-from-visit"
            className="rounded-lg border border-line bg-surface p-3 text-ink"
          >
            <h2 id="plan-from-visit" className="font-bold">
              {t("new.visitTitle")}
            </h2>
            <p className="mt-1">
              {t(visit.from === "ai" ? "new.visitAi" : "new.visitTyped")}
              {visit.from !== "ai" && visit.picture ? ` ${t("new.visitPicture")}` : null}
            </p>
          </section>
        ) : null}
        <PlanRoomsForm
          slug={slug}
          projectId={list.project.id}
          name={visit ? t("new.visitName") : ""}
          rows={visit?.rows ?? []}
          roomTypes={list.roomTypes}
          lengthUnit={visit?.bareUnit ?? list.lengthUnit}
          fromVisit={Boolean(visit)}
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
