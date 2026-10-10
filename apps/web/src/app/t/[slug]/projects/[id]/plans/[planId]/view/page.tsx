import { FloorPlanError, readFloorPlan, sceneOf, type Scene } from "@designos/floorplan";
import { focusRing, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PlanView3dLoader } from "@/components/plan-view-3d-loader";
import { apiFetch, getMe } from "@/lib/api";
import type { PlanView } from "@/lib/floor-plans";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("plan3d"))("title") };
}

/** A floor plan in 3D (PRD M4; Phase 3 S5), for everyone who sees the plan. */
export default async function PlanViewPage({
  params,
}: {
  params: Promise<{ slug: string; id: string; planId: string }>;
}) {
  const { slug, id, planId } = await params;
  const back = `/t/${slug}/projects/${id}/plans/${planId}`;
  const page = `${back}/view`;
  const t = await getTranslations("plan3d");
  const tp = await getTranslations("plans");
  const me = await getMe(slug, page);
  if (!me.permissions.includes("plans.read")) forbidden();
  const plan = await apiFetch<PlanView>(`/floor-plans/${encodeURIComponent(planId)}`, {
    tenant: slug,
    returnTo: page,
  });
  // The plan as a scene with nothing in it: the same description a design is drawn from.
  let scene: Scene | null = null;
  try {
    scene = sceneOf(readFloorPlan(plan.data), []);
  } catch (err) {
    if (!(err instanceof FloorPlanError)) throw err;
  }
  return (
    <>
      <PageHeader title={t("title")} description={t("intro", { name: plan.name })} />
      {plan.roomCount === 0 || !scene ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <>
          {plan.sourceKind === "form" ? (
            <p role="note" className="mb-3 max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
              {tp("drawing.listNote")}
            </p>
          ) : null}
          <PlanView3dLoader
            scene={scene}
            labels={{
              canvas: t("canvas", { count: plan.roomCount }),
              corner: t("corner"),
              top: t("top"),
              left: t("left"),
              right: t("right"),
              closer: t("closer"),
              farther: t("farther"),
              noWebgl: t("noWebgl"),
              lookAt: t("lookAt"),
              whole: t("whole"),
              fromDoor: t("fromDoor"),
              fromCorner: t.raw("fromCorner") as string,
              fromAbove: t("fromAbove"),
            }}
          />
          <p className="mt-3 max-w-3xl text-sm text-ink-soft">{t("note")}</p>
        </>
      )}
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
