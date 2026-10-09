import { formatMoney, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, focusRing, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { startLeadImport } from "@/lib/import-actions";
import type { ImportDetail } from "@/lib/imports";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("imports"))("title") };
}

const ERRORS = ["queue", "started", "generic"] as const;
const TONE = { preview: "neutral", queued: "neutral", running: "warn", done: "good", failed: "bad" } as const;

/**
 * One import: what the uploaded file holds (first rows, and every row that has a problem), the button that starts it,
 * and afterwards how far it is. While it is waiting or running the page reloads itself every few seconds.
 */
export default async function LeadImportDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { slug, id } = await params;
  const { error } = await searchParams;
  const base = `/t/${slug}/leads`;
  const returnTo = `${base}/import/${id}`;
  const t = await getTranslations("imports");
  const tl = await getTranslations("leads");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("leads.assign") || !me.permissions.includes("leads.write")) forbidden();
  const [detail, tenant] = await Promise.all([
    apiFetch<ImportDetail>(`/lead-imports/${encodeURIComponent(id)}`, { tenant: slug, returnTo }),
    apiFetch<{ baseCurrency: string }>("/tenant", { tenant: slug, returnTo }),
  ]);
  const errorKey = ERRORS.find((e) => e === error);
  const working = detail.status === "queued" || detail.status === "running";
  const problems = detail.totalRows - detail.validRows;
  const problemText = (code: string): string => (t.has(`rowErrors.${code}`) ? t(`rowErrors.${code}`) : code);
  const budget = (row: ImportDetail["preview"][number]): string => {
    const amount = row.lead?.budgetMaxMinor ?? row.lead?.budgetMinMinor ?? null;
    return amount === null ? "" : formatMoney(amount, tenant.baseCurrency, locale);
  };

  return (
    <>
      {working ? <meta httpEquiv="refresh" content="3" /> : null}
      <Link
        href={`${base}/import`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={detail.filename}
        actions={<Badge tone={TONE[detail.status]}>{t(`statuses.${detail.status}`)}</Badge>}
      />
      {errorKey ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${errorKey}`)}
        </p>
      ) : null}
      <Card className="mb-7 flex max-w-3xl flex-col gap-3">
        {detail.status === "preview" ? (
          <p className="font-semibold text-ink">
            {t("summaryReady", { valid: detail.validRows, total: detail.totalRows })}
          </p>
        ) : null}
        {working ? (
          <p role="status" className="font-semibold text-ink">
            {t("progress", { done: detail.processedRows, total: detail.totalRows })}
          </p>
        ) : null}
        {working && detail.failure ? (
          <p className="text-ink-soft">{t("retryNote", { reason: detail.failure })}</p>
        ) : null}
        {detail.status === "done" ? (
          <p role="status" className="font-semibold text-ink">
            {t("doneText", { created: detail.createdCount })}
          </p>
        ) : null}
        {detail.status === "failed" ? (
          <p role="alert" className="font-semibold text-bad">
            {t("failedText", { created: detail.createdCount, reason: detail.failure ?? "" })}
          </p>
        ) : null}
        {problems > 0 ? <p className="text-ink-soft">{t("summaryErrors", { count: problems })}</p> : null}
        {detail.ignoredColumns.length > 0 ? (
          <p className="text-sm text-muted">{t("ignored", { columns: detail.ignoredColumns.join(", ") })}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          {detail.status === "preview" && detail.validRows > 0 ? (
            <form action={startLeadImport}>
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="id" value={detail.id} />
              <button type="submit" className={buttonClass("primary")}>
                {t("start", { count: detail.validRows })}
              </button>
            </form>
          ) : null}
          {detail.status === "preview" && detail.validRows === 0 ? (
            <p className="font-semibold text-bad">{t("nothing")}</p>
          ) : null}
          {detail.status === "done" || detail.status === "failed" ? (
            <Link href={base} className={buttonClass("primary")}>
              {t("viewLeads")}
            </Link>
          ) : null}
          {problems > 0 ? (
            <a href={`${returnTo}/errors.csv`} className={buttonClass("secondary")}>
              {t("downloadErrors")}
            </a>
          ) : null}
        </div>
      </Card>

      {detail.errorRows.length > 0 ? (
        <section aria-labelledby="import-errors" className="mb-7">
          <h2 id="import-errors" className="mb-3 text-lg font-bold text-ink">
            {t("errorsTitle")}
          </h2>
          <Table caption={t("errorsTitle")}>
            <thead>
              <tr>
                <Th>{t("row")}</Th>
                <Th>{t("problems")}</Th>
                <Th>{t("inFile")}</Th>
              </tr>
            </thead>
            <tbody>
              {detail.errorRows.map((row) => (
                <tr key={row.line}>
                  <Td>{row.line}</Td>
                  <Td>{row.errors.map(problemText).join("; ")}</Td>
                  <Td>
                    <span className="text-sm text-ink-soft">
                      {Object.entries(row.raw ?? {})
                        .filter(([, value]) => value !== "")
                        .map(([key, value]) => `${key}: ${value}`)
                        .join(" · ")}
                    </span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      ) : null}

      <section aria-labelledby="import-preview">
        <h2 id="import-preview" className="mb-3 text-lg font-bold text-ink">
          {t("previewTitle")}
        </h2>
        <Table caption={t("previewTitle")}>
          <thead>
            <tr>
              <Th>{t("row")}</Th>
              <Th>{tl("name")}</Th>
              <Th>{tl("contact")}</Th>
              <Th>{tl("source")}</Th>
              <Th>{tl("city")}</Th>
              <Th>{tl("budget")}</Th>
              <Th>{t("problems")}</Th>
            </tr>
          </thead>
          <tbody>
            {detail.preview.map((row) => (
              <tr key={row.line}>
                <Td>{row.line}</Td>
                <Td>{row.lead?.name ?? row.raw?.Name ?? ""}</Td>
                <Td>
                  {row.lead?.phone ? <span dir="ltr">{row.lead.phone}</span> : null}
                  {row.lead?.phone && row.lead.email ? <br /> : null}
                  {row.lead?.email ? <span dir="ltr">{row.lead.email}</span> : null}
                </Td>
                <Td>{row.lead ? tl(`sources.${row.lead.source}`) : ""}</Td>
                <Td>{row.lead?.city ?? ""}</Td>
                <Td>{budget(row)}</Td>
                <Td>
                  {row.errors.length === 0 ? (
                    <Badge tone="good">{t("ready")}</Badge>
                  ) : (
                    <Badge tone="bad">{row.errors.map(problemText).join("; ")}</Badge>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
    </>
  );
}
