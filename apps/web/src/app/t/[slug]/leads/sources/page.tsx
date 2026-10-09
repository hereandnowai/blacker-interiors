import { formatMoney, INTL_TAG, minorToInput, type Locale } from "@designos/i18n";
import { buttonClass, Card, Field, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { saveSourceCosts } from "@/lib/scoring-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("sources"))("title") };
}

interface Report {
  month: string;
  currency: string;
  items: {
    source: string;
    leads: number;
    won: number;
    lost: number;
    open: number;
    monthlyCostMinor: number | null;
    costPerLeadMinor: number | null;
    costPerWinMinor: number | null;
  }[];
}

const ERRORS = ["amount", "generic"] as const;

/** Leads by source for one month, with what a lead and a win cost (PRD M1 "source ROI", P1-Q4). */
export default async function LeadSourcesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ month?: string; error?: string; saved?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const base = `/t/${slug}/leads`;
  const returnTo = `${base}/sources`;
  const t = await getTranslations("sources");
  const tl = await getTranslations("leads");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("leads.read_all")) forbidden();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month ?? "") ? q.month : undefined;
  const report = await apiFetch<Report>(`/crm/sources${month ? `?month=${month}` : ""}`, {
    tenant: slug,
    returnTo,
  });
  const canEdit = me.permissions.includes("pipeline.manage");
  const errorKey = ERRORS.find((e) => e === q.error);
  const money = (minor: number | null) =>
    minor === null ? (
      <span className="text-muted">{t("none")}</span>
    ) : (
      formatMoney(minor, report.currency, locale)
    );
  const percent = new Intl.NumberFormat(INTL_TAG[locale], { style: "percent", maximumFractionDigits: 0 });

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {errorKey ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${errorKey}`)}
        </p>
      ) : q.saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      <form method="get" className="mb-6 flex flex-wrap items-end gap-4">
        <Field label={t("month")} htmlFor="month">
          <input
            id="month"
            name="month"
            type="month"
            required
            defaultValue={report.month}
            className={inputClass}
          />
        </Field>
        <button type="submit" className={buttonClass("secondary")}>
          {t("show")}
        </button>
      </form>
      <Table caption={t("title")}>
        <thead>
          <tr>
            <Th>{tl("source")}</Th>
            <Th>{t("leads")}</Th>
            <Th>{t("won")}</Th>
            <Th>{t("lost")}</Th>
            <Th>{t("stillOpen")}</Th>
            <Th>{t("winRate")}</Th>
            <Th>{t("monthlyCost")}</Th>
            <Th>{t("costPerLead")}</Th>
            <Th>{t("costPerWin")}</Th>
          </tr>
        </thead>
        <tbody>
          {report.items.map((row) => (
            <tr key={row.source}>
              <Td>
                <span className="font-semibold">{tl(`sources.${row.source}`)}</span>
              </Td>
              <Td>{row.leads}</Td>
              <Td>{row.won}</Td>
              <Td>{row.lost}</Td>
              <Td>{row.open}</Td>
              <Td>{row.leads > 0 ? percent.format(row.won / row.leads) : ""}</Td>
              <Td>{money(row.monthlyCostMinor)}</Td>
              <Td>{row.monthlyCostMinor === null || row.leads === 0 ? "" : money(row.costPerLeadMinor)}</Td>
              <Td>{row.monthlyCostMinor === null || row.won === 0 ? "" : money(row.costPerWinMinor)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {canEdit ? (
        <Card aria-labelledby="source-costs" className="mt-7 max-w-4xl">
          <h2 id="source-costs" className="text-lg font-bold text-ink">
            {t("costsTitle")}
          </h2>
          <p className="mt-1 mb-4 text-muted">{t("costsHint", { currency: report.currency })}</p>
          <form action={saveSourceCosts} className="flex flex-col gap-4">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="month" value={month ?? ""} />
            <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
              {report.items.map((row) => (
                <Field key={row.source} label={tl(`sources.${row.source}`)} htmlFor={`cost-${row.source}`}>
                  <input
                    id={`cost-${row.source}`}
                    name={`cost.${row.source}`}
                    type="text"
                    inputMode="decimal"
                    maxLength={24}
                    autoComplete="off"
                    defaultValue={
                      row.monthlyCostMinor === null ? "" : minorToInput(row.monthlyCostMinor, report.currency)
                    }
                    className={inputClass}
                  />
                </Field>
              ))}
            </div>
            <button type="submit" className={`${buttonClass("primary")} self-start`}>
              {t("save")}
            </button>
          </form>
        </Card>
      ) : null}
    </>
  );
}
