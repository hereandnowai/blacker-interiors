import { randomUUID } from "node:crypto";
import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { closeVisit, saveVisit } from "@/lib/site-request-actions";
import { VISIT_ERRORS, type SiteVisit, type SiteVisitList } from "@/lib/site-requests";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("visits"))("title") };
}

const TONE = { planned: "warn", done: "good", cancelled: "neutral" } as const;

/**
 * Visits to a project's site (PRD M13; P5-Q15): the day the client (or someone else) comes, who comes and what
 * for, entered by staff; afterwards what came of it, or that it was called off. The client booking a visit
 * themselves comes with the client portal.
 */
export default async function VisitsPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const site = `/t/${slug}/projects/${id}/site`;
  const base = `${site}/visits`;
  const t = await getTranslations("visits");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  if (!me.permissions.includes("site.read")) forbidden();
  const list = await apiFetch<SiteVisitList>(`/projects/${encodeURIComponent(id)}/visits`, {
    tenant: slug,
    returnTo: base,
  });
  const messages: Record<string, string> = {};
  for (const key of VISIT_ERRORS) messages[key] = t(`errors.${key}`);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "full", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={list.project.id} />
    </>
  );
  /** The form a visit is entered or changed with. */
  const form = (visit?: SiteVisit) => {
    const key = visit?.id ?? "new";
    return (
      <ActionForm
        key={
          visit
            ? JSON.stringify([visit.visitOn, visit.visitTime, visit.visitors, visit.purpose])
            : String(list.items.length)
        }
        action={saveVisit}
        messages={messages}
        className="flex flex-col gap-3"
      >
        {hidden}
        {visit ? (
          <input type="hidden" name="visitId" value={visit.id} />
        ) : (
          <input type="hidden" name="newId" value={randomUUID()} />
        )}
        <div className="flex flex-wrap gap-3">
          <Field label={t("fields.day")} htmlFor={`visit-${key}-day`}>
            <input
              id={`visit-${key}-day`}
              name="visitOn"
              type="date"
              required
              defaultValue={visit?.visitOn ?? ""}
              className={inputClass}
            />
          </Field>
          <Field label={t("fields.time")} htmlFor={`visit-${key}-time`}>
            <input
              id={`visit-${key}-time`}
              name="visitTime"
              type="time"
              defaultValue={visit?.visitTime ?? ""}
              className={inputClass}
            />
          </Field>
        </div>
        <Field label={t("fields.visitors")} htmlFor={`visit-${key}-visitors`}>
          <input
            id={`visit-${key}-visitors`}
            name="visitors"
            required
            maxLength={200}
            defaultValue={visit?.visitors ?? ""}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
        <Field label={t("fields.purpose")} htmlFor={`visit-${key}-purpose`}>
          <input
            id={`visit-${key}-purpose`}
            name="purpose"
            required
            maxLength={500}
            defaultValue={visit?.purpose ?? ""}
            autoComplete="off"
            className={inputClass}
          />
        </Field>
        <div>
          <button type="submit" className={buttonClass(visit ? "secondary" : "primary")}>
            {visit ? t("save") : t("add.submit")}
          </button>
        </div>
      </ActionForm>
    );
  };
  /** The form that closes a planned visit: what came of it, or why it was called off. */
  const close = (visit: SiteVisit, how: "done" | "cancel") => (
    <details>
      <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
        {t(`${how}.title`)}
      </summary>
      <ActionForm action={closeVisit} messages={messages} className="mt-3 flex flex-wrap items-end gap-3">
        {hidden}
        <input type="hidden" name="visitId" value={visit.id} />
        <input type="hidden" name="how" value={how} />
        <Field label={t(`${how}.outcome`)} htmlFor={`visit-${visit.id}-${how}`}>
          <input
            id={`visit-${visit.id}-${how}`}
            name="outcome"
            required
            maxLength={2000}
            autoComplete="off"
            className={`${inputClass} w-80 max-w-full`}
          />
        </Field>
        <button type="submit" className={buttonClass("secondary")}>
          {t(`${how}.submit`)}
        </button>
      </ActionForm>
    </details>
  );

  return (
    <>
      <Link
        href={site}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToSite")}
      </Link>
      <PageHeader title={t("title")} description={list.project.name} />
      <div className="flex max-w-3xl flex-col gap-6">
        {list.items.length === 0 ? <p className="text-muted">{t("empty")}</p> : null}
        <ul className="flex flex-col gap-4">
          {list.items.map((visit) => (
            <li key={visit.id}>
              <Card aria-labelledby={`visit-${visit.id}`} className="flex flex-col gap-2">
                <h2 id={`visit-${visit.id}`} className="flex flex-wrap items-center gap-2 font-bold text-ink">
                  {date(visit.visitOn)}
                  {visit.visitTime ? <bdi dir="ltr">{visit.visitTime}</bdi> : null}
                  <Badge tone={TONE[visit.status]}>{t(`statuses.${visit.status}`)}</Badge>
                </h2>
                <p className="text-ink">{visit.visitors}</p>
                <p className="text-ink-soft">{visit.purpose}</p>
                {visit.outcome ? (
                  <p className="whitespace-pre-line text-ink">
                    <span className="font-semibold">
                      {t(visit.status === "cancelled" ? "calledOff" : "cameOfIt")}:{" "}
                    </span>
                    {visit.outcome}
                  </p>
                ) : null}
                {visit.actions.includes("done") ? close(visit, "done") : null}
                {visit.actions.includes("cancel") ? close(visit, "cancel") : null}
                {visit.actions.includes("edit") ? (
                  <details>
                    <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                      {t("change")}
                    </summary>
                    <div className="mt-3">{form(visit)}</div>
                  </details>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
        {list.canAdd ? (
          <Card aria-labelledby="visit-add">
            <h2 id="visit-add" className="mb-3 text-lg font-bold text-ink">
              {t("add.title")}
            </h2>
            {form()}
          </Card>
        ) : null}
      </div>
    </>
  );
}
