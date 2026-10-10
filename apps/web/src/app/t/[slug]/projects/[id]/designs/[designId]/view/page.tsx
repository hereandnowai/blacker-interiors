import { focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { DesignFurnish } from "@/components/design-furnish";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import type { DesignRenders, DesignView, Furnishing } from "@/lib/designs";
import type { PlanView } from "@/lib/floor-plans";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("designs"))("view3d.title") };
}

/**
 * A design in 3D (PRD M4; Phase 3 S5, V2 and V3): the floor plan it stands on, raised, with every line that has a
 * place built from its parts. For everyone who sees the design and the plan; whoever may change a draft also
 * moves its lines here, and keeps a view as a picture. It is a sketch of where things stand and how much room
 * they take, not a photograph of the furniture.
 */
export default async function DesignViewPage({
  params,
}: {
  params: Promise<{ slug: string; id: string; designId: string }>;
}) {
  const { slug, id, designId } = await params;
  const back = `/t/${slug}/projects/${id}/designs/${designId}`;
  const page = `${back}/view`;
  const t = await getTranslations("designs");
  const tp = await getTranslations("plans");
  const me = await getMe(slug, page);
  if (!me.permissions.includes("designs.read") || !me.permissions.includes("plans.read")) forbidden();
  const design = await apiFetch<DesignView>(`/designs/${encodeURIComponent(designId)}`, {
    tenant: slug,
    returnTo: page,
  });
  const plan = design.plan
    ? await apiFetch<PlanView>(`/floor-plans/${encodeURIComponent(design.plan.id)}`, {
        tenant: slug,
        returnTo: page,
      })
    : null;
  // The plan as it is drawn and the design's lines with their sizes and places: what the screen works from.
  const answer = plan
    ? await rawApi<Furnishing>(`/designs/${encodeURIComponent(designId)}/furnishing`, slug)
    : null;
  const furnishing = answer?.status === 200 ? (answer.body as Furnishing) : null;
  const rendered = furnishing
    ? await rawApi<DesignRenders>(`/designs/${encodeURIComponent(designId)}/renders`, slug)
    : null;
  return (
    <>
      <PageHeader title={t("view3d.title")} description={t("view3d.intro", { name: design.name })} />
      {!plan || plan.roomCount === 0 || !furnishing ? (
        <p className="text-muted">{t("view3d.noPlan")}</p>
      ) : (
        <>
          {plan.sourceKind === "form" ? (
            <p role="note" className="mb-3 max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
              {tp("drawing.listNote")}
            </p>
          ) : null}
          <DesignFurnish
            slug={slug}
            projectId={design.project.id}
            designId={design.id}
            furnishing={furnishing}
            renders={rendered?.status === 200 ? (rendered.body as DesignRenders) : null}
          />
        </>
      )}
      <p className="mt-6">
        <Link
          href={back}
          className={`rounded text-sm text-ink-soft underline underline-offset-4 ${focusRing}`}
        >
          {t("view3d.back")}
        </Link>
      </p>
    </>
  );
}
