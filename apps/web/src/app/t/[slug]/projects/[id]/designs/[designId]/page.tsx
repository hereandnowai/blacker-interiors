import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { BillingPdfButton } from "@/components/billing-pdf-button";
import { DesignForm } from "@/components/design-form";
import { DesignPictures } from "@/components/design-pictures";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import { designStep, estimateDesign } from "@/lib/design-actions";
import {
  DESIGN_STATUS_TONE,
  DESIGN_STEP_ERRORS,
  ROOM_ASPECTS,
  sideOfWall,
  type DesignCatalogueItem,
  type DesignRoom,
  type DesignStep,
  type DesignView,
} from "@/lib/designs";
import type { PlanList } from "@/lib/floor-plans";

interface AiStatus {
  available: boolean;
  consent: "granted" | "declined" | "none";
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("designs"))("title") };
}

/**
 * A design of a project (PRD M4; Phase 3 S6): its style, palette, budget tier and brief, and room by room what
 * was chosen and the modules that go in. While it is a draft, whoever designs changes it here; in review and
 * once approved it is shown as it stands, with the steps that the reader may take.
 */
export default async function DesignPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string; designId: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug, id, designId } = await params;
  const project = `/t/${slug}/projects/${id}`;
  const page = `${project}/designs/${designId}`;
  const t = await getTranslations("designs");
  const tp = await getTranslations("plans");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, page);
  if (!me.permissions.includes("designs.read")) forbidden();
  const design = await apiFetch<DesignView>(`/designs/${encodeURIComponent(designId)}`, {
    tenant: slug,
    returnTo: page,
  });
  const can = (step: DesignStep): boolean => design.steps.includes(step);
  // Whoever writes quotes can have the first estimate made from what goes into the rooms.
  const canEstimate = me.permissions.includes("quotes.write") && design.itemCount > 0;
  const roomTypes = can("save")
    ? (
        await apiFetch<PlanList>(`/projects/${encodeURIComponent(id)}/floor-plans`, {
          tenant: slug,
          returnTo: page,
        })
      ).roomTypes
    : [];
  const catalogue =
    can("save") && me.permissions.includes("catalog.read")
      ? ((await rawApi<{ items: DesignCatalogueItem[] }>("/catalog/items?show=active&limit=500", slug))
          ?.body as { items?: DesignCatalogueItem[] } | undefined)
      : undefined;
  // Whether AI may suggest a room's words: asked only where the form is shown and the person may use AI. If the
  // answer does not come, the form is simply as it always was.
  const aiStatus =
    can("save") && me.permissions.includes("ai.use")
      ? ((await rawApi<AiStatus>("/ai/status", slug))?.body as Partial<AiStatus> | undefined)
      : undefined;
  const ai =
    aiStatus?.available && aiStatus.consent ? { available: true, consent: aiStatus.consent } : undefined;
  const messages: Record<string, string> = {};
  for (const key of DESIGN_STEP_ERRORS) messages[key] = t(`errors.${key}`);
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  const unit = tp(`areaUnits.${design.areaUnit}`);
  const roomType = (type: string): string => (tp.has(`roomTypes.${type}`) ? tp(`roomTypes.${type}`) : type);
  const wallName = (room: DesignRoom, key: string): string => {
    const side = sideOfWall(room.planWalls, key);
    return side
      ? t(`items.sides.${side}`)
      : t("items.wallN", { n: room.planWalls.findIndex((w) => w.key === key) + 1 });
  };
  const problemText = (codes: string[]): string =>
    codes.map((code) => (t.has(`problems.${code}`) ? t(`problems.${code}`) : code)).join("; ");
  const placedCount = design.rooms.reduce(
    (sum, room) => sum + room.items.filter((item) => item.footprint).length,
    0,
  );
  const hidden = (step: string) => (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={design.project.id} />
      <input type="hidden" name="designId" value={design.id} />
      <input type="hidden" name="step" value={step} />
    </>
  );
  return (
    <>
      <PageHeader title={design.name} description={t("ofProject", { project: design.project.name })} />
      <p className="mb-5 flex flex-wrap items-center gap-3 text-ink">
        <Badge tone={DESIGN_STATUS_TONE[design.status]}>{t(`statuses.${design.status}`)}</Badge>
        <span>{t("version", { n: design.version })}</span>
        {design.plan ? (
          <span>
            <Link
              href={`${project}/plans/${design.plan.id}`}
              className={`rounded underline underline-offset-4 ${focusRing}`}
            >
              {t("onPlan", { name: design.plan.name })}
            </Link>
            {design.plan.verified ? null : <span className="text-ink-soft"> {t("planNotChecked")}</span>}
          </span>
        ) : (
          <span className="text-ink-soft">{t("noPlan")}</span>
        )}
      </p>
      {(await searchParams).saved === "1" ? (
        <p role="status" className="mb-5 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      {design.reviewNote ? (
        <p role="note" className="mb-5 max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
          {t("sentBack", { name: design.reviewedBy ?? t("someone"), note: design.reviewNote })}
        </p>
      ) : null}

      <div className="flex max-w-5xl flex-col gap-6">
        {can("save") ? (
          <Card>
            <DesignForm
              key={design.updatedAt}
              slug={slug}
              design={design}
              roomTypes={roomTypes}
              catalogue={catalogue?.items ?? []}
              ai={ai}
            />
          </Card>
        ) : (
          <>
            <Card aria-labelledby="design-look" className="flex flex-col gap-3">
              <h2 id="design-look" className="text-lg font-bold text-ink">
                {t("look.title")}
              </h2>
              <p className="text-ink">
                {design.style ? t(`styles.${design.style}`) : t("look.noStyle")},{" "}
                {t(`tiers.${design.budgetTier}`)}
              </p>
              {design.palette.length > 0 ? (
                <ul aria-label={t("look.palette")} className="flex flex-wrap gap-2">
                  {design.palette.map((colour, i) => (
                    <li
                      key={`${colour}:${String(i)}`}
                      className="flex items-center gap-2 text-sm text-ink-soft"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-block size-8 rounded border border-line-strong"
                        style={{ backgroundColor: colour }}
                      />
                      <bdi dir="ltr">{colour}</bdi>
                    </li>
                  ))}
                </ul>
              ) : null}
              {design.brief ? <p className="max-w-3xl whitespace-pre-line text-ink">{design.brief}</p> : null}
            </Card>
            {design.rooms.map((room, i) => (
              <Card key={`${room.name}:${String(i)}`} aria-labelledby={`design-room-${String(i)}`}>
                <h2 id={`design-room-${String(i)}`} className="mb-2 text-lg font-bold text-ink">
                  {room.name}
                </h2>
                <p className="mb-2 text-ink-soft">
                  {roomType(room.type)}
                  {room.area ? `, ${tp("area", { area: room.area, unit })}` : ""}
                </p>
                {[...ROOM_ASPECTS, "notes" as const].some((aspect) => room[aspect]) ? (
                  <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
                    {[...ROOM_ASPECTS, "notes" as const].map((aspect) =>
                      room[aspect] ? (
                        <div key={aspect} className="contents">
                          <dt className="font-semibold text-ink">
                            {aspect === "notes" ? t("rooms.notes") : t(`aspects.${aspect}`)}
                          </dt>
                          <dd className="text-ink">{room[aspect]}</dd>
                        </div>
                      ) : null,
                    )}
                  </dl>
                ) : null}
                {room.items.length > 0 ? (
                  <ul className="mt-3 flex flex-col gap-1 text-ink">
                    {room.items.map((item, n) => (
                      <li key={`${item.description}:${String(n)}`}>
                        {t("items.line", { quantity: item.quantity, description: item.description })}
                        {item.width || item.height || item.depth ? (
                          <>
                            {" "}
                            <bdi dir="ltr" className="text-ink-soft">
                              {[item.width, item.height, item.depth].filter(Boolean).join(" x ")}
                            </bdi>
                          </>
                        ) : null}
                        {item.wallKey && room.planWalls.some((w) => w.key === item.wallKey) ? (
                          <span className="block text-sm text-ink-soft">
                            {t("items.stands", {
                              wall: wallName(room, item.wallKey),
                              distance: item.fromCorner ?? "0",
                            })}
                          </span>
                        ) : null}
                        {item.floor ? (
                          <span className="block text-sm text-ink-soft">
                            {t("items.standsOnFloor", { across: item.floor.x, down: item.floor.y })}
                          </span>
                        ) : null}
                        {item.problems.length > 0 ? (
                          <span className="block text-sm font-semibold text-warn">
                            {t("problems.check", { why: problemText(item.problems) })}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-muted">{t("items.none")}</p>
                )}
              </Card>
            ))}
          </>
        )}

        {can("save") || design.pictures.length > 0 ? (
          <Card aria-labelledby="design-pictures" className="flex flex-col gap-3">
            <h2 id="design-pictures" className="text-lg font-bold text-ink">
              {t("pictures.title")}
            </h2>
            {can("save") ? (
              <DesignPictures
                key={design.pictures.map((picture) => picture.id).join(":")}
                slug={slug}
                projectId={design.project.id}
                designId={design.id}
                pictures={design.pictures}
              />
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {design.pictures.map((picture) => (
                  <li key={picture.id} className="flex flex-col gap-1">
                    <img
                      src={`${page}/pictures/${picture.id}`}
                      alt={t("pictures.alt", { title: picture.title })}
                      loading="lazy"
                      className="aspect-[4/3] w-full rounded-lg border border-line object-cover"
                    />
                    <span className="font-semibold text-ink" dir="auto">
                      {picture.title}
                    </span>
                    {picture.inDeck ? null : (
                      <span className="text-sm text-ink-soft">{t("pictures.notInDeck")}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : null}

        {design.plan && me.permissions.includes("plans.read") ? (
          <Card aria-labelledby="design-3d" className="flex flex-col gap-3">
            <h2 id="design-3d" className="text-lg font-bold text-ink">
              {t("view3d.title")}
            </h2>
            <p className="max-w-3xl text-ink-soft">
              {placedCount > 0 ? t("view3d.placed", { count: placedCount }) : t("view3d.none")}
            </p>
            <div>
              <Link href={`${page}/view`} className={buttonClass("secondary")}>
                {t("view3d.link")}
              </Link>
            </div>
          </Card>
        ) : null}

        {design.roomCount > 0 || design.pictures.some((picture) => picture.inDeck) ? (
          <Card aria-labelledby="design-deck" className="flex flex-col gap-3">
            <h2 id="design-deck" className="text-lg font-bold text-ink">
              {t("deck.title")}
            </h2>
            <p className="max-w-3xl text-ink-soft">
              {t(design.status === "approved" ? "deck.note" : "deck.draftNote")}
            </p>
            <div>
              <BillingPdfButton
                slug={slug}
                kind="design_deck"
                id={design.id}
                returnTo={page}
                label={t("deck.pdf")}
                name={t("deck.pdf")}
              />
            </div>
            {design.pictures.some((picture) => picture.inDeck) ? (
              <div>
                <BillingPdfButton
                  slug={slug}
                  kind="design_deck"
                  id={design.id}
                  returnTo={page}
                  label={t("deck.picturesOnly")}
                  name={t("deck.picturesOnly")}
                  withoutWords
                />
              </div>
            ) : null}
          </Card>
        ) : null}

        <Card aria-labelledby="design-client" className="flex flex-col gap-3">
          <h2 id="design-client" className="text-lg font-bold text-ink">
            {t("client.title")}
          </h2>
          <p className="max-w-3xl text-ink-soft">{t("client.intro")}</p>
          <p className="font-semibold text-ink">
            {design.client.shared && design.client.sharedAt
              ? t("client.shown", { date: when.format(new Date(design.client.sharedAt)) })
              : design.status === "approved"
                ? t("client.notShown")
                : t("client.notApproved")}
          </p>
          {design.client.decision && design.client.decidedAt ? (
            <div role="note" className="max-w-3xl rounded-lg border border-line bg-surface p-3 text-ink">
              <p className="font-semibold">
                {t(design.client.decision === "approved" ? "client.approved" : "client.changes", {
                  version: design.client.decisionVersion ?? design.version,
                  date: when.format(new Date(design.client.decidedAt)),
                })}
              </p>
              {design.client.note ? (
                <p dir="auto" className="mt-1 whitespace-pre-line">
                  {design.client.note}
                </p>
              ) : null}
              {design.client.decisionVersion !== design.version ? (
                <p className="mt-1 text-sm text-ink-soft">{t("client.older")}</p>
              ) : null}
            </div>
          ) : design.client.shared ? (
            <p className="text-ink-soft">{t("client.waiting")}</p>
          ) : null}
          {design.client.canShare || design.client.canUnshare ? (
            <ActionForm action={designStep} messages={messages}>
              {hidden(design.client.canShare ? "share" : "unshare")}
              <button type="submit" className={buttonClass(design.client.canShare ? "primary" : "ghost")}>
                {t(design.client.canShare ? "client.share" : "client.unshare")}
              </button>
            </ActionForm>
          ) : null}
        </Card>

        {design.steps.some((step) => step !== "save") || canEstimate ? (
          <Card aria-labelledby="design-steps" className="flex flex-col gap-4">
            <h2 id="design-steps" className="text-lg font-bold text-ink">
              {t("steps.title")}
            </h2>
            {canEstimate ? (
              <ActionForm action={estimateDesign} messages={messages} className="flex flex-col gap-2">
                {hidden("estimate")}
                <p className="max-w-3xl text-ink-soft">{t("steps.estimateNote")}</p>
                <div>
                  <button type="submit" className={buttonClass("secondary")}>
                    {t("steps.estimate")}
                  </button>
                </div>
              </ActionForm>
            ) : null}
            {design.status === "in_review" && design.submittedAt ? (
              <p className="text-ink-soft">
                {t("steps.submittedBy", {
                  name: design.submittedBy ?? t("someone"),
                  date: when.format(new Date(design.submittedAt)),
                })}
              </p>
            ) : null}
            {design.status === "approved" && design.reviewedAt ? (
              <p className="text-ink-soft">
                {t("steps.approvedBy", {
                  name: design.reviewedBy ?? t("someone"),
                  date: when.format(new Date(design.reviewedAt)),
                })}
              </p>
            ) : null}
            {(["submit", "approve", "reopen"] as const).filter(can).map((step) => (
              <ActionForm key={step} action={designStep} messages={messages} className="flex flex-col gap-2">
                {hidden(step)}
                <p className="max-w-3xl text-ink-soft">{t(`steps.${step}Note`)}</p>
                <div>
                  <button type="submit" className={buttonClass(step === "reopen" ? "secondary" : "primary")}>
                    {t(`steps.${step}`)}
                  </button>
                </div>
              </ActionForm>
            ))}
            {can("send_back") ? (
              <ActionForm action={designStep} messages={messages} className="flex max-w-xl flex-col gap-2">
                {hidden("send_back")}
                <Field label={t("steps.note")} htmlFor="design-send-back-note">
                  <textarea
                    id="design-send-back-note"
                    name="note"
                    required
                    rows={2}
                    maxLength={1000}
                    className={inputClass}
                  />
                </Field>
                <div>
                  <button type="submit" className={buttonClass("secondary")}>
                    {t("steps.send_back")}
                  </button>
                </div>
              </ActionForm>
            ) : null}
            {can("delete") ? (
              <details className="rounded-xl border border-line bg-surface p-4">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.delete")}
                </summary>
                <ActionForm action={designStep} messages={messages} className="mt-3 flex flex-col gap-3">
                  {hidden("delete")}
                  <p className="text-ink-soft">{t("steps.deleteNote")}</p>
                  <div>
                    <button type="submit" className={buttonClass("secondary")}>
                      {t("steps.deleteYes")}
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
