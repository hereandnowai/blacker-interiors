import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { uploadLeadImport } from "@/lib/import-actions";
import type { ImportSummary } from "@/lib/imports";
import { memberLabel } from "@/lib/leads";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("imports"))("title") };
}

const ERRORS = [
  "empty",
  "too_large",
  "too_many_rows",
  "no_name_column",
  "unreadable",
  "noFile",
  "generic",
] as const;
const TONE = { preview: "neutral", queued: "neutral", running: "warn", done: "good", failed: "bad" } as const;

/** Upload a CSV file of leads to be checked, and see the recent imports (PRD M1 "CSV import"). */
export default async function LeadImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { slug } = await params;
  const { error } = await searchParams;
  const base = `/t/${slug}/leads`;
  const returnTo = `${base}/import`;
  const t = await getTranslations("imports");
  const ts = await getTranslations("sources");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("leads.assign") || !me.permissions.includes("leads.write")) forbidden();
  const imports = await apiFetch<{ items: ImportSummary[] }>("/lead-imports", { tenant: slug, returnTo });
  const errorKey = ERRORS.find((e) => e === error);
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {ts("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {errorKey ? (
        <p role="alert" className="mb-6 max-w-3xl rounded-lg bg-bad-tint p-3 font-semibold text-bad">
          {t(`errors.${errorKey}`)}
        </p>
      ) : null}
      <Card className="mb-7 flex max-w-3xl flex-col gap-4">
        <p className="text-ink-soft">{t("how")}</p>
        <a
          href={`${returnTo}/template.csv`}
          className={`self-start rounded font-semibold text-accent underline underline-offset-4 ${focusRing}`}
        >
          {t("template")}
        </a>
        <form action={uploadLeadImport} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="slug" value={slug} />
          <Field label={t("file")} htmlFor="import-file">
            <input
              id="import-file"
              name="file"
              type="file"
              accept=".csv,text/csv"
              required
              className={`min-h-11 rounded-lg border border-field bg-surface p-2 text-ink ${focusRing}`}
            />
          </Field>
          <button type="submit" className={buttonClass("primary")}>
            {t("upload")}
          </button>
        </form>
      </Card>
      <h2 className="mb-3 text-lg font-bold text-ink">{t("recent")}</h2>
      {imports.items.length === 0 ? (
        <p className="text-muted">{t("none")}</p>
      ) : (
        <Table caption={t("recent")}>
          <thead>
            <tr>
              <Th>{t("colFile")}</Th>
              <Th>{t("colWhen")}</Th>
              <Th>{t("colBy")}</Th>
              <Th>{t("colStatus")}</Th>
              <Th>{t("colResult")}</Th>
            </tr>
          </thead>
          <tbody>
            {imports.items.map((item) => (
              <tr key={item.id}>
                <Td>
                  <Link
                    href={`${returnTo}/${item.id}`}
                    className={`rounded font-semibold text-accent underline-offset-4 hover:underline ${focusRing}`}
                  >
                    {item.filename}
                  </Link>
                </Td>
                <Td>
                  <time dateTime={item.createdAt}>{when.format(new Date(item.createdAt))}</time>
                </Td>
                <Td>{item.by ? memberLabel(item.by) : ""}</Td>
                <Td>
                  <Badge tone={TONE[item.status]}>{t(`statuses.${item.status}`)}</Badge>
                </Td>
                <Td>{item.status === "preview" ? "" : item.createdCount}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
