import { INTL_TAG, type Locale } from "@designos/i18n";
import { buttonClass, Card, DescriptionList, focusRing, inputClass } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { LanguageSwitcher } from "@/components/language-switcher";
import { portalCall, SLUG } from "@/lib/portal";
import { answerPortalDesign } from "@/lib/portal-actions";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ASPECTS = ["finishes", "lighting", "ceiling", "flooring", "walls"] as const;
const ERRORS = ["generic", "note", "design_answered", "gone"] as const;

/** A design as its client sees it (`GET /public/portal/projects/:id/designs/:designId`). */
interface PortalDesign {
  id: string;
  name: string;
  version: number;
  style: string | null;
  palette: string[];
  brief: string | null;
  rooms: ({
    name: string;
    type: string;
    notes: string | null;
    items: { description: string; quantity: string }[];
  } & Record<(typeof ASPECTS)[number], string | null>)[];
  pictures: { id: string; title: string }[];
  deck: boolean;
  decision: { decision: "approved" | "changes_requested"; decidedAt: string; note: string | null } | null;
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("portal.design"))("title"), robots: { index: false } };
}

/**
 * A design in the client's own page (PRD M6 "approval"; Phase 3 S9): the rooms in the designer's words, the
 * pictures that are in the deck, the deck itself if it was printed, and the client's answer. They answer once
 * for each version that is shown to them: they approve it, or say what should change. No price is shown: a
 * design has none.
 */
export default async function PortalDesignPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string; designId: string }>;
  searchParams: Promise<{ answered?: string }>;
}) {
  const { slug, id, designId } = await params;
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(designId)) notFound();
  const project = `/portal/${slug}/projects/${id}`;
  const base = `${project}/designs/${designId}`;
  const answer = await portalCall(slug, `/projects/${id}/designs/${designId}`);
  if (answer?.status !== 200) {
    if (answer?.status === 404) notFound();
    redirect(`/portal/${slug}`);
  }
  const design = answer.body as PortalDesign;
  const t = await getTranslations("portal.design");
  const ts = await getTranslations("designs");
  const tp = await getTranslations("plans");
  const locale = (await getLocale()) as Locale;
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const colours = design.palette.filter((colour) => /^#[0-9a-f]{6}$/i.test(colour));
  return (
    <main id="main" className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p>
            <Link
              href={project}
              className={`rounded text-ink-soft underline underline-offset-4 ${focusRing}`}
            >
              {t("back")}
            </Link>
          </p>
          <h1 className="mt-2 text-[1.75rem] leading-tight font-bold tracking-tight text-ink">
            <bdi>{design.name}</bdi>
          </h1>
          <p className="mt-1 text-muted">{t("version", { version: design.version })}</p>
        </div>
        <LanguageSwitcher />
      </div>
      {(await searchParams).answered === "1" && design.decision ? (
        <p role="status" className="mb-5 rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("answer.thanks")}
        </p>
      ) : null}
      <div className="flex flex-col gap-6">
        <Card className="flex flex-col gap-4">
          <DescriptionList
            items={[
              {
                label: t("style"),
                value:
                  design.style && ts.has(`styles.${design.style}`)
                    ? ts(`styles.${design.style}`)
                    : design.style,
              },
              ...(design.brief ? [{ label: t("brief"), value: <span dir="auto">{design.brief}</span> }] : []),
            ]}
          />
          {colours.length > 0 ? (
            <div>
              <h2 className="mb-2 text-sm text-muted">{t("palette")}</h2>
              <ul className="flex flex-wrap gap-2">
                {colours.map((colour) => (
                  <li key={colour} className="flex items-center gap-2 text-sm text-ink">
                    <span
                      aria-hidden="true"
                      className="inline-block h-8 w-8 rounded border border-line"
                      style={{ backgroundColor: colour }}
                    />
                    <bdi dir="ltr">{colour}</bdi>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {design.deck ? (
            <p>
              <a href={`${base}/deck?locale=${locale}`} className={buttonClass("secondary")}>
                {t("deck")}
              </a>
            </p>
          ) : null}
          <p className="text-sm text-ink-soft">{t("noPrice")}</p>
        </Card>

        {design.pictures.length > 0 ? (
          <Card aria-labelledby="portal-design-pictures" className="flex flex-col gap-4">
            <h2 id="portal-design-pictures" className="text-lg font-bold text-ink">
              {t("pictures")}
            </h2>
            <ul className="grid gap-4 sm:grid-cols-2">
              {design.pictures.map((picture) => (
                <li key={picture.id}>
                  <figure className="flex flex-col gap-1">
                    <img
                      src={`${base}/picture/${picture.id}`}
                      alt={t("pictureAlt", { title: picture.title })}
                      loading="lazy"
                      className="w-full rounded-lg border border-line"
                    />
                    <figcaption className="text-sm text-ink-soft">
                      <bdi>{picture.title}</bdi>
                    </figcaption>
                  </figure>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card aria-labelledby="portal-design-rooms" className="flex flex-col gap-4">
          <h2 id="portal-design-rooms" className="text-lg font-bold text-ink">
            {t("rooms")}
          </h2>
          {design.rooms.map((room, i) => (
            <section
              key={i}
              aria-label={room.name}
              className="border-t border-line pt-4 first:border-t-0 first:pt-0"
            >
              <h3 className="font-bold text-ink">
                <bdi>{room.name}</bdi>
                <span className="ms-2 font-normal text-ink-soft">
                  {tp.has(`roomTypes.${room.type}`) ? tp(`roomTypes.${room.type}`) : room.type}
                </span>
              </h3>
              {room.notes ? (
                <p dir="auto" className="mt-1 whitespace-pre-line text-ink">
                  {room.notes}
                </p>
              ) : null}
              {ASPECTS.some((aspect) => room[aspect]) ? (
                <div className="mt-3">
                  <DescriptionList
                    items={ASPECTS.filter((aspect) => room[aspect]).map((aspect) => ({
                      label: t(`aspects.${aspect}`),
                      value: <span dir="auto">{room[aspect]}</span>,
                    }))}
                  />
                </div>
              ) : null}
              {room.items.length > 0 ? (
                <div className="mt-3">
                  <h4 className="text-sm text-muted">{t("items")}</h4>
                  <ul className="mt-1 list-disc ps-5 text-ink">
                    {room.items.map((item, n) => (
                      <li key={n}>
                        <span dir="auto">{item.description}</span>
                        {item.quantity !== "1" ? (
                          <span className="text-ink-soft"> × {item.quantity}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          ))}
        </Card>

        <Card aria-labelledby="portal-design-answer" className="flex flex-col gap-3">
          <h2 id="portal-design-answer" className="text-lg font-bold text-ink">
            {t("answer.heading")}
          </h2>
          {design.decision ? (
            <div className="text-ink">
              <p className="font-semibold">
                {t(design.decision.decision === "approved" ? "answer.approved" : "answer.changesRequested", {
                  date: when.format(new Date(design.decision.decidedAt)),
                })}
              </p>
              {design.decision.note ? (
                <p dir="auto" className="mt-1 whitespace-pre-line">
                  {design.decision.note}
                </p>
              ) : null}
            </div>
          ) : (
            <ActionForm action={answerPortalDesign} messages={messages} className="flex flex-col gap-4">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="projectId" value={id} />
              <input type="hidden" name="designId" value={design.id} />
              <p className="max-w-3xl text-ink-soft">{t("answer.intro")}</p>
              <fieldset className="flex flex-col gap-2">
                <legend className="sr-only">{t("answer.heading")}</legend>
                <label className="flex min-h-11 items-center gap-3 text-ink">
                  <input type="radio" name="decision" value="approved" required />
                  {t("answer.approve")}
                </label>
                <label className="flex min-h-11 items-center gap-3 text-ink">
                  <input type="radio" name="decision" value="changes_requested" required />
                  {t("answer.changes")}
                </label>
              </fieldset>
              <div className="flex max-w-2xl flex-col gap-1">
                <label htmlFor="portal-design-note" className="text-sm font-semibold text-ink">
                  {t("answer.note")}
                </label>
                <textarea
                  id="portal-design-note"
                  name="note"
                  rows={4}
                  maxLength={1000}
                  aria-describedby="portal-design-note-hint"
                  className={`${inputClass} py-2`}
                />
                <p id="portal-design-note-hint" className="text-sm text-ink-soft">
                  {t("answer.noteHint")}
                </p>
              </div>
              <div>
                <button type="submit" className={buttonClass("primary")}>
                  {t("answer.send")}
                </button>
              </div>
            </ActionForm>
          )}
        </Card>
      </div>
    </main>
  );
}
