import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import {
  finishInspection,
  raisePointSnag,
  removeInspection,
  reopenInspection,
  saveAnswers,
} from "@/lib/inspection-actions";
import { INSPECTION_ERRORS, INSPECTION_RESULTS, type Inspection } from "@/lib/inspections";
import { SITE_ITEM_TONE } from "@/lib/site-items";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("inspections"))("title") };
}

const TONE = { pass: "good", fail: "bad", na: "neutral" } as const;

/**
 * One inspection (PRD M13; P5-Q18): its points, each of which passes, fails or does not apply, with a note. A
 * point that fails can be made into a snag, which is then followed on the snag list. Whoever inspects says when
 * it is done.
 */
export default async function InspectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string; inspectionId: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug, id, inspectionId } = await params;
  const asked = await searchParams;
  const site = `/t/${slug}/projects/${id}/site`;
  const base = `${site}/inspections`;
  const page = `${base}/${inspectionId}`;
  const t = await getTranslations("inspections");
  const ti = await getTranslations("siteItems");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, page);
  if (!me.permissions.includes("site.read")) forbidden();
  const inspection = await apiFetch<Inspection>(`/inspections/${encodeURIComponent(inspectionId)}`, {
    tenant: slug,
    returnTo: page,
  });
  const can = (step: Inspection["actions"][number]): boolean => inspection.actions.includes(step);
  const messages: Record<string, string> = {};
  for (const key of INSPECTION_ERRORS) messages[key] = t(`errors.${key}`);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="projectId" value={inspection.project.id} />
      <input type="hidden" name="inspectionId" value={inspection.id} />
    </>
  );
  const failed = inspection.points.filter((point) => point.result === "fail");

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={inspection.title}
        description={`${inspection.project.name} · ${day.format(new Date(`${inspection.inspectedOn}T00:00:00Z`))}`}
      />
      <p className="mb-6 flex flex-wrap items-center gap-2">
        <Badge tone={inspection.status === "done" ? "good" : "warn"}>
          {t(`statuses.${inspection.status}`)}
        </Badge>
        <span className="text-ink-soft">{t("counts", inspection.counts)}</span>
      </p>
      <div className="flex flex-col gap-6">
        <section aria-labelledby="inspection-points" className="max-w-4xl">
          <h2 id="inspection-points" className="mb-2 text-lg font-bold text-ink">
            {t("points.title")}
          </h2>
          {asked.saved ? (
            <p role="status" className="mb-3 rounded-lg bg-good-tint p-3 font-semibold text-good">
              {t("points.saved")}
            </p>
          ) : null}
          {can("answer") ? (
            <ActionForm
              // Starts afresh with what was saved; keeps what was chosen when it was refused.
              key={JSON.stringify(inspection.points.map((p) => [p.result, p.note]))}
              action={saveAnswers}
              messages={messages}
              className="flex flex-col gap-4"
            >
              {hidden}
              {inspection.points.map((point, i) => (
                <fieldset key={point.id} className="rounded-xl border border-line bg-surface p-4">
                  <legend className="px-1 font-semibold text-ink">
                    {String(i + 1)}. {point.point}
                  </legend>
                  <input type="hidden" name="pointId" value={point.id} />
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    {(["", ...INSPECTION_RESULTS] as const).map((result) => (
                      <label key={result} className="flex min-h-11 items-center gap-2 text-ink">
                        <input
                          type="radio"
                          name={`result-${point.id}`}
                          value={result}
                          defaultChecked={(point.result ?? "") === result}
                          className="size-5"
                        />
                        {result === "" ? t("results.open") : t(`results.${result}`)}
                      </label>
                    ))}
                  </div>
                  <input
                    name={`note-${point.id}`}
                    maxLength={1000}
                    defaultValue={point.note ?? ""}
                    autoComplete="off"
                    aria-label={t("points.noteFor", { n: i + 1 })}
                    placeholder={t("points.note")}
                    className={`${inputClass} mt-2 w-full`}
                  />
                </fieldset>
              ))}
              <Field label={t("notes")} htmlFor="inspection-notes">
                <textarea
                  id="inspection-notes"
                  name="notes"
                  rows={2}
                  maxLength={2000}
                  defaultValue={inspection.notes ?? ""}
                  className={inputClass}
                />
              </Field>
              <div>
                <button type="submit" className={buttonClass("primary")}>
                  {t("points.save")}
                </button>
              </div>
            </ActionForm>
          ) : (
            <>
              <ol className="flex flex-col">
                {inspection.points.map((point, i) => (
                  <li key={point.id} className="border-t border-line py-2 first:border-t-0">
                    <span className="flex flex-wrap items-center gap-2 text-ink">
                      <span>
                        {String(i + 1)}. {point.point}
                      </span>
                      {point.result ? (
                        <Badge tone={TONE[point.result]}>{t(`results.${point.result}`)}</Badge>
                      ) : (
                        <Badge tone="warn">{t("results.open")}</Badge>
                      )}
                    </span>
                    {point.note ? <span className="block text-sm text-muted">{point.note}</span> : null}
                  </li>
                ))}
              </ol>
              {inspection.notes ? (
                <p className="mt-3 whitespace-pre-line text-ink">
                  <span className="font-semibold">{t("notes")}: </span>
                  {inspection.notes}
                </p>
              ) : null}
            </>
          )}
        </section>

        {failed.length > 0 ? (
          <Card id="failed" aria-labelledby="inspection-failed" className="max-w-3xl">
            <h2 id="inspection-failed" className="mb-2 text-lg font-bold text-ink">
              {t("failed.title")}
            </h2>
            <ul className="flex flex-col">
              {failed.map((point) => (
                <li
                  key={point.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-2 first:border-t-0"
                >
                  <span className="min-w-0 flex-1 text-ink">
                    {point.point}
                    {point.note ? <span className="block text-sm text-muted">{point.note}</span> : null}
                  </span>
                  {point.snag ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`${site}/items/${point.snag.id}`}
                        className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                      >
                        {ti("numbered.snag", { number: point.snag.number })}
                      </Link>
                      <Badge tone={SITE_ITEM_TONE[point.snag.status]}>
                        {ti(`statuses.${point.snag.status}`)}
                      </Badge>
                    </span>
                  ) : point.canRaiseSnag ? (
                    <ActionForm action={raisePointSnag} messages={messages}>
                      {hidden}
                      <input type="hidden" name="pointId" value={point.id} />
                      <button
                        type="submit"
                        aria-label={t("failed.raiseFor", { point: point.point })}
                        className={buttonClass("secondary")}
                      >
                        {t("failed.raise")}
                      </button>
                    </ActionForm>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {can("done") || can("reopen") || can("delete") ? (
          <Card aria-labelledby="inspection-steps" className="flex max-w-3xl flex-col gap-3">
            <h2 id="inspection-steps" className="text-lg font-bold text-ink">
              {t("steps.title")}
            </h2>
            {can("done") ? (
              <ActionForm action={finishInspection} messages={messages} className="flex flex-col gap-2">
                {hidden}
                <p className="text-ink-soft">{t("steps.doneHint")}</p>
                <div>
                  <button type="submit" className={buttonClass("primary")}>
                    {t("steps.done")}
                  </button>
                </div>
              </ActionForm>
            ) : null}
            {can("reopen") ? (
              <ActionForm action={reopenInspection} messages={messages}>
                {hidden}
                <button type="submit" className={buttonClass("secondary")}>
                  {t("steps.reopen")}
                </button>
              </ActionForm>
            ) : null}
            {can("delete") ? (
              <details>
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("steps.delete")}
                </summary>
                <ActionForm action={removeInspection} messages={messages} className="mt-3">
                  {hidden}
                  <button type="submit" className={buttonClass("secondary")}>
                    {t("steps.deleteYes")}
                  </button>
                </ActionForm>
              </details>
            ) : null}
          </Card>
        ) : null}
        <p className="text-sm text-muted">
          {[
            inspection.startedBy ? t("startedBy", { name: inspection.startedBy }) : null,
            inspection.doneBy ? t("doneBy", { name: inspection.doneBy }) : null,
          ]
            .filter((part): part is string => part !== null)
            .join(" ")}
        </p>
      </div>
    </>
  );
}
