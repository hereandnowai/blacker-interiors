import { formatMoney, INTL_TAG, type Locale } from "@designos/i18n";
import { buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { BillingPdfButton } from "@/components/billing-pdf-button";
import { apiFetch, getMe } from "@/lib/api";
import { saveHandover } from "@/lib/handover-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("handover"))("title") };
}

interface Handover {
  project: { id: string; name: string };
  client: string | null;
  today: string;
  handedOverOn: string | null;
  warrantyNotes: string | null;
  notes: string | null;
  contract: { id: string; number: string; currency: string; valueMinor: number; changeOrders: number } | null;
  snags: { raised: number; closed: number; open: number };
  inspections: { done: number; open: number };
  files: { documents: number; signed: number; photos: number };
  warnings: ("snags_open" | "inspections_open" | "no_contract" | "no_date")[];
  actions: "edit"[];
}

/**
 * The handover of a project (PRD M13; P5-Q16): how things stand before it, the day and the warranty, and the
 * pack to give the client: a PDF, and a zip of the project's documents and photos. The figures come from the
 * API; nothing is worked out here.
 */
export default async function HandoverPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug, id } = await params;
  const asked = await searchParams;
  const site = `/t/${slug}/projects/${id}/site`;
  const page = `${site}/handover`;
  const t = await getTranslations("handover");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, page);
  if (!me.permissions.includes("site.read")) forbidden();
  const handover = await apiFetch<Handover>(`/handovers/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo: page,
  });
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const canEdit = handover.actions.includes("edit");
  const messages = { date: t("errors.date"), generic: t("errors.generic") };
  const facts: [string, string][] = [
    ...(handover.client ? ([[t("facts.client"), handover.client]] as [string, string][]) : []),
    ...(handover.contract
      ? ([
          [
            t("facts.contract"),
            `${handover.contract.number}: ${formatMoney(handover.contract.valueMinor, handover.contract.currency, locale)}`,
          ],
          [t("facts.changeOrders"), String(handover.contract.changeOrders)],
        ] as [string, string][])
      : []),
    [t("facts.snags"), t("facts.snagsCount", handover.snags)],
    [t("facts.inspections"), t("facts.inspectionsCount", handover.inspections)],
    [t("facts.files"), t("facts.filesCount", handover.files)],
  ];

  return (
    <>
      <Link
        href={site}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToSite")}
      </Link>
      <PageHeader title={t("title")} description={handover.project.name} />
      <div className="flex max-w-3xl flex-col gap-6">
        {handover.warnings.length > 0 ? (
          <div role="note" className="rounded-lg border border-warn bg-warn-tint p-3 text-ink">
            <p className="font-semibold">{t("warnings.title")}</p>
            <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
              {handover.warnings.map((warning) => (
                <li key={warning}>{t(`warnings.${warning}`)}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <Card aria-labelledby="handover-facts">
          <h2 id="handover-facts" className="mb-2 text-lg font-bold text-ink">
            {t("facts.title")}
          </h2>
          <dl className="flex flex-col gap-1">
            {facts.map(([label, value]) => (
              <div key={label} className="flex flex-wrap gap-x-4 text-ink">
                <dt className="w-52 text-ink-soft">{label}</dt>
                <dd className="min-w-0 flex-1">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card aria-labelledby="handover-said" className="flex flex-col gap-3">
          <h2 id="handover-said" className="text-lg font-bold text-ink">
            {t("said.title")}
          </h2>
          {asked.saved ? (
            <p role="status" className="rounded-lg bg-good-tint p-3 font-semibold text-good">
              {t("said.saved")}
            </p>
          ) : null}
          {canEdit ? (
            <ActionForm
              key={JSON.stringify([handover.handedOverOn, handover.warrantyNotes, handover.notes])}
              action={saveHandover}
              messages={messages}
              className="flex flex-col gap-3"
            >
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="projectId" value={handover.project.id} />
              <Field label={t("said.day")} htmlFor="handover-day">
                <input
                  id="handover-day"
                  name="handedOverOn"
                  type="date"
                  defaultValue={handover.handedOverOn ?? ""}
                  className={`${inputClass} w-56`}
                />
              </Field>
              <Field label={t("said.warranty")} htmlFor="handover-warranty">
                <textarea
                  id="handover-warranty"
                  name="warrantyNotes"
                  rows={4}
                  maxLength={4000}
                  defaultValue={handover.warrantyNotes ?? ""}
                  className={inputClass}
                />
              </Field>
              <Field label={t("said.notes")} htmlFor="handover-notes">
                <textarea
                  id="handover-notes"
                  name="notes"
                  rows={3}
                  maxLength={4000}
                  defaultValue={handover.notes ?? ""}
                  className={inputClass}
                />
              </Field>
              <div>
                <button type="submit" className={buttonClass("secondary")}>
                  {t("said.save")}
                </button>
              </div>
            </ActionForm>
          ) : (
            <dl className="flex flex-col gap-2 text-ink">
              {(
                [
                  [t("said.day"), handover.handedOverOn ? date(handover.handedOverOn) : null],
                  [t("said.warranty"), handover.warrantyNotes],
                  [t("said.notes"), handover.notes],
                ] as const
              )
                .filter((pair): pair is readonly [string, string] => pair[1] !== null)
                .map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-sm font-semibold text-ink-soft">{label}</dt>
                    <dd className="whitespace-pre-line">{value}</dd>
                  </div>
                ))}
            </dl>
          )}
        </Card>

        <Card aria-labelledby="handover-pack" className="flex flex-col gap-3">
          <h2 id="handover-pack" className="text-lg font-bold text-ink">
            {t("pack.title")}
          </h2>
          <p className="text-ink-soft">{t("pack.intro")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <BillingPdfButton
              slug={slug}
              kind="handover_pack"
              id={handover.project.id}
              returnTo={page}
              label={t("pack.pdf")}
              name={t("pack.pdf")}
            />
            <a href={`${page}/documents.zip`} className={buttonClass("secondary")}>
              {t("pack.zip")}
            </a>
          </div>
        </Card>
      </div>
    </>
  );
}
