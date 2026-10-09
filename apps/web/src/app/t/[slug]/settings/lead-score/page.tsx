import { LEAD_SOURCES } from "@designos/config";
import { minorToInput } from "@designos/i18n";
import { buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { saveScoring } from "@/lib/scoring-actions";
import { BAND_ROWS } from "@/lib/scoring-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("scoring"))("title") };
}

interface Scoring {
  budgetBands: { fromMinor: number; points: number }[];
  sources: Record<string, number>;
  respondedInTime: number;
  siteVisitDone: number;
}

const ERRORS = ["amount", "points", "duplicate", "generic"] as const;

/** The weights of the rule-based lead score (PRD M1 "lead scoring", P1-Q2). */
export default async function LeadScorePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { slug } = await params;
  const { error, saved } = await searchParams;
  const returnTo = `/t/${slug}/settings/lead-score`;
  const t = await getTranslations("scoring");
  const tl = await getTranslations("leads");
  const tp = await getTranslations("pipeline");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("pipeline.manage")) forbidden();
  const [scoring, tenant] = await Promise.all([
    apiFetch<Scoring>("/crm/scoring", { tenant: slug, returnTo }),
    apiFetch<{ baseCurrency: string }>("/tenant", { tenant: slug, returnTo }),
  ]);
  const errorKey = ERRORS.find((e) => e === error);
  const pointsInput = (id: string, name: string, value: number) => (
    <input
      id={id}
      name={name}
      type="number"
      inputMode="numeric"
      min={0}
      max={100}
      step={1}
      required
      defaultValue={value}
      className={`${inputClass} w-28`}
    />
  );

  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {tp("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {errorKey ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${errorKey}`)}
        </p>
      ) : saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      <form action={saveScoring} className="flex max-w-3xl flex-col gap-6">
        <input type="hidden" name="slug" value={slug} />
        <Card aria-labelledby="score-sources">
          <h2 id="score-sources" className="mb-4 text-lg font-bold text-ink">
            {t("sourcesTitle")}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            {LEAD_SOURCES.map((source) => (
              <Field key={source} label={tl(`sources.${source}`)} htmlFor={`score-source-${source}`}>
                {pointsInput(`score-source-${source}`, `source.${source}`, scoring.sources[source] ?? 0)}
              </Field>
            ))}
          </div>
        </Card>
        <Card aria-labelledby="score-events">
          <h2 id="score-events" className="mb-4 text-lg font-bold text-ink">
            {t("eventsTitle")}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("respondedInTime")} htmlFor="score-in-time">
              {pointsInput("score-in-time", "respondedInTime", scoring.respondedInTime)}
            </Field>
            <Field label={t("siteVisitDone")} htmlFor="score-visit">
              {pointsInput("score-visit", "siteVisitDone", scoring.siteVisitDone)}
            </Field>
          </div>
        </Card>
        <Card aria-labelledby="score-bands">
          <h2 id="score-bands" className="text-lg font-bold text-ink">
            {t("bandsTitle")}
          </h2>
          <p className="mt-1 mb-4 text-muted">{t("bandsHint", { currency: tenant.baseCurrency })}</p>
          <div className="flex flex-col gap-3">
            {Array.from({ length: BAND_ROWS }, (_, row) => {
              const band = scoring.budgetBands[row];
              return (
                <div key={row} className="flex flex-wrap items-end gap-3">
                  <Field
                    label={t("bandFrom", { number: row + 1 })}
                    htmlFor={`score-band-from-${String(row)}`}
                  >
                    <input
                      id={`score-band-from-${String(row)}`}
                      name={`band.${String(row)}.from`}
                      type="text"
                      inputMode="decimal"
                      maxLength={24}
                      autoComplete="off"
                      defaultValue={band ? minorToInput(band.fromMinor, tenant.baseCurrency) : ""}
                      className={inputClass}
                    />
                  </Field>
                  <Field
                    label={t("bandPoints", { number: row + 1 })}
                    htmlFor={`score-band-points-${String(row)}`}
                  >
                    <input
                      id={`score-band-points-${String(row)}`}
                      name={`band.${String(row)}.points`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      step={1}
                      defaultValue={band?.points ?? ""}
                      className={`${inputClass} w-28`}
                    />
                  </Field>
                </div>
              );
            })}
          </div>
        </Card>
        <button type="submit" className={`${buttonClass("primary")} self-start`}>
          {t("save")}
        </button>
      </form>
    </>
  );
}
