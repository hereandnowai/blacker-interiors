import type { Scene } from "@designos/floorplan";
import { focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PlanView3dLoader } from "@/components/plan-view-3d-loader";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import type { DesignView } from "@/lib/designs";
import type { PlanView } from "@/lib/floor-plans";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("designs"))("view3d.title") };
}

/**
 * A design in 3D (PRD M4; Phase 3 S5): the floor plan it stands on, raised, with every line that has a place as
 * a box of its size. For everyone who sees the design and the plan. The boxes say where things stand and how
 * much room they take; they are not pictures of the furniture.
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
  const t3 = await getTranslations("plan3d");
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
  // The design as one scene: the plan's walls and floors, and every line that has a place, built from its parts.
  const answer = plan ? await rawApi<Scene>(`/designs/${encodeURIComponent(designId)}/scene`, slug) : null;
  const scene = answer?.status === 200 ? (answer.body as Scene) : null;
  const lines = design.rooms.flatMap((room) => room.items);
  const modules = scene?.modules ?? [];
  const toCheck = lines.filter((item) => item.problems.length > 0).length;
  return (
    <>
      <PageHeader title={t("view3d.title")} description={t("view3d.intro", { name: design.name })} />
      {!plan || plan.roomCount === 0 || !scene ? (
        <p className="text-muted">{t("view3d.noPlan")}</p>
      ) : (
        <>
          {plan.sourceKind === "form" ? (
            <p role="note" className="mb-3 max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
              {tp("drawing.listNote")}
            </p>
          ) : null}
          {modules.length === 0 ? <p className="mb-3 max-w-3xl text-ink">{t("view3d.none")}</p> : null}
          {toCheck > 0 ? (
            <p role="note" className="mb-3 max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
              {t("view3d.toCheck", { count: toCheck })}
            </p>
          ) : null}
          <PlanView3dLoader
            scene={scene}
            {...(design.steps.includes("save")
              ? {
                  picture: {
                    slug,
                    projectId: design.project.id,
                    designId: design.id,
                    take: t("view3d.take"),
                    taking: t("view3d.taking"),
                    taken: t.raw("view3d.taken") as string,
                    failed: t("view3d.takeFailed"),
                  },
                }
              : {})}
            labels={{
              canvas: t("view3d.canvas", { rooms: plan.roomCount, modules: modules.length }),
              corner: t3("corner"),
              top: t3("top"),
              left: t3("left"),
              right: t3("right"),
              closer: t3("closer"),
              farther: t3("farther"),
              noWebgl: t3("noWebgl"),
              lookAt: t3("lookAt"),
              whole: t3("whole"),
              fromDoor: t3("fromDoor"),
              fromCorner: t3.raw("fromCorner") as string,
              fromAbove: t3("fromAbove"),
            }}
          />
          <p className="mt-3 max-w-3xl text-sm text-ink-soft">{t("view3d.note")}</p>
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
