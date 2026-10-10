import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { PhotoPicker } from "@/components/photo-picker";
import { SITE_ITEM_ERRORS, SiteItemForm } from "@/components/site-item-form";
import { apiFetch, getMe } from "@/lib/api";
import {
  addSiteItemPhotos,
  closeSiteItem,
  fixSiteItem,
  removeSiteItemPhoto,
  reopenSiteItem,
} from "@/lib/site-item-actions";
import { SITE_ITEM_TONE, type SiteItem } from "@/lib/site-items";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("siteItems"))("title") };
}

const PHOTO_PROBLEMS = [
  "none",
  "too_large",
  "file_kind",
  "file_missing",
  "too_many_files",
  "storage_unavailable",
  "site_item_wrong_state",
  "generic",
] as const;

/**
 * One snag or issue (PRD M13): what it is, its photos, and what was done about it. Whoever is on site marks a
 * snag as fixed; whoever inspects closes it, or opens it again with the reason. An issue is closed when it no
 * longer stands in the way.
 */
export default async function SiteItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string; itemId: string }>;
  searchParams: Promise<{ photo?: string }>;
}) {
  const { slug, id, itemId } = await params;
  const asked = await searchParams;
  const list = `/t/${slug}/projects/${id}/site/items`;
  const page = `${list}/${itemId}`;
  const t = await getTranslations("siteItems");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, page);
  if (!me.permissions.includes("site.read")) forbidden();
  const item = await apiFetch<SiteItem>(`/site-items/${encodeURIComponent(itemId)}`, {
    tenant: slug,
    returnTo: page,
  });
  const can = (step: SiteItem["actions"][number]): boolean => item.actions.includes(step);
  const messages: Record<string, string> = {};
  for (const key of SITE_ITEM_ERRORS) messages[key] = t(`errors.${key}`);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium" });
  const on = (iso: string): string => when.format(new Date(iso));
  const someone = t("someone");
  const photoProblem =
    asked.photo === "added"
      ? null
      : (PHOTO_PROBLEMS.find((p) => p === asked.photo) ?? (asked.photo ? "generic" : null));
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={item.project.id} />
      <input type="hidden" name="itemId" value={item.id} />
    </>
  );
  const facts: [string, string][] = [
    ...(item.details ? ([[t("fields.details"), item.details]] as [string, string][]) : []),
    ...(item.location ? ([[t("fields.location"), item.location]] as [string, string][]) : []),
    [t("fields.priority"), t(`priorities.${item.priority}`)],
    ...(item.assignedTo ? ([[t("fields.assignedTo"), item.assignedTo]] as [string, string][]) : []),
    ...(item.dueOn ? ([[t("fields.dueOn"), date(item.dueOn)]] as [string, string][]) : []),
  ];
  const history = [
    t("history.raised", { name: item.raisedBy ?? someone, date: on(item.raisedAt) }),
    ...(item.reopenReason ? [t("history.reopened", { reason: item.reopenReason })] : []),
    ...(item.fixedAt
      ? [
          `${t("history.fixed", { name: item.fixedBy ?? someone, date: on(item.fixedAt) })}${item.fixNote ? ` ${item.fixNote}` : ""}`,
        ]
      : []),
    ...(item.closedAt
      ? [
          `${t("history.closed", { name: item.closedBy ?? someone, date: on(item.closedAt) })}${item.closeNote ? ` ${item.closeNote}` : ""}`,
        ]
      : []),
  ];

  return (
    <>
      <Link
        href={`${list}?kind=${item.kind}`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={`${t(`numbered.${item.kind}`, { number: item.number })}: ${item.title}`}
        description={item.project.name}
      />
      <p className="mb-6 flex flex-wrap gap-2">
        <Badge tone={SITE_ITEM_TONE[item.status]}>{t(`statuses.${item.status}`)}</Badge>
        {item.late ? <Badge tone="bad">{t("late")}</Badge> : null}
      </p>
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="site-item-facts" className="max-w-3xl">
          <h2 id="site-item-facts" className="mb-2 text-lg font-bold text-ink">
            {t("details")}
          </h2>
          <dl className="flex flex-col gap-1">
            {facts.map(([label, value]) => (
              <div key={label} className="flex flex-wrap gap-x-4 text-ink">
                <dt className="w-44 text-ink-soft">{label}</dt>
                <dd className="min-w-0 flex-1 whitespace-pre-line">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>

        {can("fix") || can("close") || can("reopen") ? (
          <Card aria-labelledby="site-item-steps" className="flex max-w-3xl flex-col gap-4">
            <h2 id="site-item-steps" className="text-lg font-bold text-ink">
              {t("steps.title")}
            </h2>
            {can("fix") ? (
              <ActionForm action={fixSiteItem} messages={messages} className="flex flex-wrap items-end gap-3">
                {hidden}
                <Field label={t("steps.fixNote")} htmlFor="site-item-fix-note">
                  <input
                    id="site-item-fix-note"
                    name="note"
                    maxLength={1000}
                    autoComplete="off"
                    className={`${inputClass} w-72 max-w-full`}
                  />
                </Field>
                <button type="submit" className={buttonClass("primary")}>
                  {t("steps.fix")}
                </button>
              </ActionForm>
            ) : null}
            {can("close") ? (
              <ActionForm
                action={closeSiteItem}
                messages={messages}
                className="flex flex-wrap items-end gap-3"
              >
                {hidden}
                <Field label={t("steps.closeNote")} htmlFor="site-item-close-note">
                  <input
                    id="site-item-close-note"
                    name="note"
                    maxLength={1000}
                    autoComplete="off"
                    className={`${inputClass} w-72 max-w-full`}
                  />
                </Field>
                <button type="submit" className={buttonClass(can("fix") ? "secondary" : "primary")}>
                  {t(`steps.close.${item.kind}`)}
                </button>
              </ActionForm>
            ) : null}
            {can("reopen") ? (
              <details>
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.reopen")}
                </summary>
                <ActionForm
                  action={reopenSiteItem}
                  messages={messages}
                  className="mt-3 flex flex-wrap items-end gap-3"
                >
                  {hidden}
                  <Field label={t("steps.reopenReason")} htmlFor="site-item-reopen-reason">
                    <input
                      id="site-item-reopen-reason"
                      name="reason"
                      required
                      maxLength={1000}
                      autoComplete="off"
                      className={`${inputClass} w-72 max-w-full`}
                    />
                  </Field>
                  <button type="submit" className={buttonClass("secondary")}>
                    {t("steps.reopenYes")}
                  </button>
                </ActionForm>
              </details>
            ) : null}
          </Card>
        ) : null}

        <section id="photos" aria-labelledby="site-item-photos" className="flex max-w-4xl flex-col gap-3">
          <h2 id="site-item-photos" className="text-lg font-bold text-ink">
            {t("photos.title")}
          </h2>
          {asked.photo === "added" ? (
            <p role="status" className="max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
              {t("photos.saved")}
            </p>
          ) : null}
          {photoProblem ? (
            <p role="alert" className="max-w-3xl rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
              {t(`photos.problems.${photoProblem}`)}
            </p>
          ) : null}
          {item.photos.length === 0 ? <p className="text-muted">{t("photos.none")}</p> : null}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {item.photos.map((photo) => (
              <li key={photo.id} className="flex flex-col gap-1">
                <a
                  href={`${page}/photos/${photo.id}`}
                  className={`block overflow-hidden rounded-lg border border-line ${focusRing}`}
                >
                  {/* A photo from our own address; its size is not known before it is loaded. */}
                  <img
                    src={`${page}/photos/${photo.id}`}
                    alt={t("photos.alt", { name: photo.fileName })}
                    loading="lazy"
                    className="aspect-square w-full object-cover"
                  />
                </a>
                {can("photo") ? (
                  <form action={removeSiteItemPhoto}>
                    {hidden}
                    <input type="hidden" name="photoId" value={photo.id} />
                    <button
                      type="submit"
                      aria-label={t("photos.removeNamed", { name: photo.fileName })}
                      className={buttonClass("ghost")}
                    >
                      {t("photos.remove")}
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          {can("photo") ? (
            <form action={addSiteItemPhotos} className="flex flex-col gap-2">
              {hidden}
              <PhotoPicker
                id="site-item-photo-files"
                name="photos"
                label={t("photos.choose")}
                submit={t("photos.add")}
                working={t("photos.working")}
              />
            </form>
          ) : null}
        </section>

        <Card aria-labelledby="site-item-history" className="max-w-3xl">
          <h2 id="site-item-history" className="mb-2 text-lg font-bold text-ink">
            {t("history.title")}
          </h2>
          <ul className="flex flex-col gap-1 text-ink">
            {history.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Card>

        {can("edit") ? (
          <details className="max-w-3xl rounded-xl border border-line bg-surface p-5">
            <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
              {t("change")}
            </summary>
            <div className="mt-4">
              <SiteItemForm slug={slug} projectId={item.project.id} kind={item.kind} item={item} />
            </div>
          </details>
        ) : null}
      </div>
    </>
  );
}
