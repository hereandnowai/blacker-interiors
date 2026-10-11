import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { PlanDrawing } from "@/components/plan-drawing";
import { PlanReading, type AiForReading } from "@/components/plan-reading";
import { PlanRoomsForm } from "@/components/plan-rooms-form";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import { addPlanPicture, planStep } from "@/lib/floor-plan-actions";
import { PLAN_STATUS_TONE, PLAN_STEP_ERRORS, rowsOf, type PlanView } from "@/lib/floor-plans";
import type { PlanReading as Reading } from "@/lib/plan-reading-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("plans"))("title") };
}

/**
 * A floor plan of a project (PRD M3): the rooms with the size the drawing states and the area that comes to,
 * the plan drawn to scale, and whether a person has checked it. Every area is worked out by the server from
 * the rooms' outlines; nothing on this page is added up here.
 */
export default async function PlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string; planId: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug, id, planId } = await params;
  const project = `/t/${slug}/projects/${id}`;
  const page = `${project}/plans/${planId}`;
  const t = await getTranslations("plans");
  const tr = await getTranslations("planReading");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, page);
  if (!me.permissions.includes("plans.read")) forbidden();
  const plan = await apiFetch<PlanView>(`/floor-plans/${encodeURIComponent(planId)}`, {
    tenant: slug,
    returnTo: page,
  });
  const can = (action: PlanView["actions"][number]): boolean => plan.actions.includes(action);
  // Reading the rooms from the drawing: only for a plan that has one. If the answer does not come, the page is
  // simply as it always was, and the rooms are typed or traced.
  const canWrite = me.permissions.includes("plans.write");
  const asked = plan.picture
    ? ((await rawApi<{ enabled: boolean; reading: Reading | null }>(`/floor-plans/${plan.id}/reading`, slug))
        ?.body as Partial<{ enabled: boolean; reading: Reading | null }> | undefined)
    : undefined;
  const reading = asked?.reading ?? null;
  // Rooms that were drawn are changed in the editor, not replaced by a list.
  const replaceable = plan.roomCount === 0 || plan.sourceKind === "form";
  const showReading =
    plan.picture !== null && (reading !== null || (asked?.enabled === true && canWrite && replaceable));
  const aiStatus =
    showReading && canWrite
      ? ((await rawApi<AiForReading>("/ai/status", slug))?.body as Partial<AiForReading> | undefined)
      : undefined;
  const ai: AiForReading = {
    available: aiStatus?.available === true,
    consent: aiStatus?.consent ?? "none",
    canUse: aiStatus?.canUse === true,
  };
  const unit = t(`areaUnits.${plan.areaUnit}`);
  const withUnit = (area: string): string => t("area", { area, unit });
  const roomType = (type: string): string => (t.has(`roomTypes.${type}`) ? t(`roomTypes.${type}`) : type);
  const messages: Record<string, string> = {};
  for (const key of PLAN_STEP_ERRORS) messages[key] = t(`errors.${key}`);
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={plan.project.id} />
      <input type="hidden" name="planId" value={plan.id} />
    </>
  );
  return (
    <>
      <PageHeader title={plan.name} description={t("ofProject", { project: plan.project.name })} />
      <p className="mb-5 flex flex-wrap items-center gap-3 text-ink">
        <Badge tone={PLAN_STATUS_TONE[plan.status]}>{t(`statuses.${plan.status}`)}</Badge>
        <span>{t(`sources.${plan.sourceKind}`)}</span>
        {plan.status === "verified" && plan.verifiedAt ? (
          <span className="text-ink-soft">
            {plan.verifiedBy
              ? t("steps.verifiedBy", { name: plan.verifiedBy, date: when.format(new Date(plan.verifiedAt)) })
              : t("steps.verifiedOn", { date: when.format(new Date(plan.verifiedAt)) })}
          </span>
        ) : null}
      </p>
      {(await searchParams).saved === "1" ? (
        <p role="status" className="mb-5 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}

      <div className="flex max-w-4xl flex-col gap-6">
        <Card aria-labelledby="plan-rooms">
          <h2 id="plan-rooms" className="mb-3 text-lg font-bold text-ink">
            {t("rooms.title")}
          </h2>
          {plan.rooms.length === 0 ? (
            <p className="text-muted">{t("rooms.none")}</p>
          ) : (
            <Table caption={t("rooms.table")}>
              <thead>
                <tr>
                  <Th scope="col">{t("rooms.name")}</Th>
                  <Th scope="col">{t("rooms.type")}</Th>
                  <Th scope="col">{t("rooms.stated")}</Th>
                  <Th scope="col" className="text-end">
                    {t("rooms.area", { unit })}
                  </Th>
                </tr>
              </thead>
              <tbody>
                {plan.rooms.map((room) => (
                  <tr key={room.key}>
                    <Th scope="row">{room.name}</Th>
                    <Td>{roomType(room.type)}</Td>
                    <Td>
                      <bdi dir="ltr">{room.stated ?? t("rooms.notStated")}</bdi>
                    </Td>
                    <Td className="text-end tabular-nums">{room.area}</Td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <Th scope="row" colSpan={3}>
                    {t("rooms.total", { count: plan.roomCount })}
                  </Th>
                  <Td className="text-end font-bold tabular-nums">{plan.area}</Td>
                </tr>
              </tfoot>
            </Table>
          )}
        </Card>

        {plan.rooms.length > 0 ? (
          <Card aria-labelledby="plan-drawing">
            <h2 id="plan-drawing" className="mb-3 text-lg font-bold text-ink">
              {t("drawing.title")}
            </h2>
            {plan.sourceKind === "form" ? (
              <p
                role="note"
                className="mb-3 max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink"
              >
                {t("drawing.listNote")}
              </p>
            ) : null}
            <PlanDrawing
              data={plan.data}
              label={t("drawing.label", { count: plan.roomCount })}
              areas={Object.fromEntries(plan.rooms.map((room) => [room.key, withUnit(room.area)]))}
            />
            <p className="mt-3">
              <Link href={`${page}/view`} className={buttonClass("secondary")}>
                {t("drawing.in3d")}
              </Link>
            </p>
          </Card>
        ) : null}

        {plan.picture || can("picture") ? (
          <Card aria-labelledby="plan-picture" className="flex flex-col gap-3">
            <h2 id="plan-picture" className="text-lg font-bold text-ink">
              {t("picture.title")}
            </h2>
            {plan.picture ? (
              <>
                <img
                  src={`${page}/picture?v=${encodeURIComponent(plan.picture.id)}`}
                  alt={t("picture.alt", { name: plan.picture.fileName })}
                  className="max-h-96 w-auto max-w-full rounded-lg border border-line"
                />
                <p className="max-w-3xl text-ink-soft">{t("picture.traceNote")}</p>
                {can("picture") ? (
                  <ActionForm action={planStep} messages={messages}>
                    {hidden}
                    <input type="hidden" name="step" value="unpicture" />
                    <button type="submit" className={buttonClass("ghost")}>
                      {t("picture.remove")}
                    </button>
                  </ActionForm>
                ) : null}
              </>
            ) : (
              <ActionForm action={addPlanPicture} messages={messages} className="flex flex-col gap-3">
                {hidden}
                <p className="max-w-3xl text-ink-soft">{t("picture.intro")}</p>
                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="plan-picture-file" className="text-sm font-semibold text-ink">
                      {t("picture.choose")}
                    </label>
                    <input
                      id="plan-picture-file"
                      name="picture"
                      type="file"
                      required
                      accept="image/jpeg,image/png"
                      className={`${inputClass} py-2`}
                    />
                  </div>
                  <button type="submit" className={buttonClass("secondary")}>
                    {t("picture.add")}
                  </button>
                </div>
              </ActionForm>
            )}
          </Card>
        ) : null}

        {showReading && plan.picture ? (
          <Card aria-labelledby="plan-reading" className="flex flex-col gap-3">
            <h2 id="plan-reading" className="text-lg font-bold text-ink">
              {tr("title")}
            </h2>
            <PlanReading
              key={reading ? `${reading.id}:${reading.status}` : "none"}
              slug={slug}
              projectId={plan.project.id}
              planId={plan.id}
              planName={plan.name}
              page={page}
              pictureUrl={`${page}/picture?v=${encodeURIComponent(plan.picture.id)}`}
              canWrite={canWrite && replaceable}
              ai={ai}
              roomTypes={plan.roomTypes}
              initial={reading}
            />
          </Card>
        ) : null}

        {can("verify") || can("unverify") || can("edit") || can("delete") ? (
          <Card aria-labelledby="plan-steps" className="flex flex-col gap-4">
            <h2 id="plan-steps" className="text-lg font-bold text-ink">
              {t("steps.title")}
            </h2>
            {can("verify") || can("unverify") ? (
              <ActionForm action={planStep} messages={messages} className="flex flex-col gap-2">
                {hidden}
                <input type="hidden" name="step" value={can("verify") ? "verify" : "unverify"} />
                <p className="max-w-3xl text-ink-soft">
                  {t(can("verify") ? "steps.verifyNote" : "steps.unverifyNote")}
                </p>
                <div>
                  <button type="submit" className={buttonClass(can("verify") ? "primary" : "secondary")}>
                    {t(can("verify") ? "steps.verify" : "steps.unverify")}
                  </button>
                </div>
              </ActionForm>
            ) : null}
            {can("edit") ? (
              <div className="flex flex-col gap-2">
                <p className="max-w-3xl text-ink-soft">{t("steps.editIntro")}</p>
                <div>
                  <Link href={`${page}/edit`} className={buttonClass("secondary")}>
                    {t("steps.edit")}
                  </Link>
                </div>
              </div>
            ) : null}
            {can("edit_rooms") ? (
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.editRooms")}
                </summary>
                <div className="mt-4">
                  {plan.status === "verified" ? (
                    <p className="mb-3 text-ink-soft">{t("steps.editNote")}</p>
                  ) : null}
                  <PlanRoomsForm
                    key={plan.updatedAt}
                    slug={slug}
                    projectId={plan.project.id}
                    planId={plan.id}
                    name={plan.name}
                    rows={rowsOf(plan)}
                    roomTypes={plan.roomTypes}
                    lengthUnit={plan.lengthUnit}
                  />
                </div>
              </details>
            ) : null}
            {can("delete") ? (
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.remove")}
                </summary>
                <ActionForm action={planStep} messages={messages} className="mt-3 flex flex-col gap-3">
                  {hidden}
                  <input type="hidden" name="step" value="delete" />
                  <p className="text-ink-soft">{t("steps.removeNote")}</p>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("steps.removeYes")}
                    </button>
                  </div>
                </ActionForm>
              </details>
            ) : null}
          </Card>
        ) : null}
      </div>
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
