import { INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Field, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { RFQ_STATUSES, type RfqSummary } from "@/lib/rfqs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("rfqs"))("title") };
}

/**
 * Requests for prices (PRD M11): what vendors were asked to price, newest first, and how many have answered.
 * Whoever buys writes a new one.
 */
export default async function RfqsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const { slug } = await params;
  const asked = await searchParams;
  const base = `/t/${slug}/buying/rfqs`;
  const t = await getTranslations("rfqs");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, base);
  if (!me.permissions.includes("purchases.read")) forbidden();
  const status = RFQ_STATUSES.find((s) => s === asked.status) ?? "";
  const { items } = await apiFetch<{ items: RfqSummary[] }>(`/rfqs${status ? `?status=${status}` : ""}`, {
    tenant: slug,
    returnTo: base,
  });
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");

  return (
    <>
      <Link
        href={`/t/${slug}/buying`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("backToBuying")}
      </Link>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          me.permissions.includes("purchases.write") ? (
            <Link href={`${base}/new`} className={buttonClass("primary")}>
              {t("addOne")}
            </Link>
          ) : undefined
        }
      />
      <form key={status} role="search" method="get" className="mb-5 flex flex-wrap items-end gap-3">
        <Field label={t("status")} htmlFor="rfqs-status">
          <select id="rfqs-status" name="status" defaultValue={status} className={inputClass}>
            <option value="">{t("anyStatus")}</option>
            {RFQ_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass("secondary")}>
          {t("apply")}
        </button>
        {status ? (
          <Link href={base} className={buttonClass("ghost")}>
            {t("reset")}
          </Link>
        ) : null}
      </form>
      {items.length === 0 ? (
        <p className="text-muted">{t(status ? "noMatch" : "empty")}</p>
      ) : (
        <Table caption={t("title")}>
          <thead>
            <tr>
              <Th>{t("request")}</Th>
              <Th>{t("fields.project")}</Th>
              <Th>{t("fields.neededBy")}</Th>
              <Th>{t("lines")}</Th>
              <Th>{t("answers")}</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((rfq) => (
              <tr key={rfq.id}>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`${base}/${rfq.id}`}
                      className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      <bdi dir="ltr">{rfq.number}</bdi>
                    </Link>
                    <Badge tone={rfq.status === "open" ? "warn" : "neutral"}>
                      {t(`statuses.${rfq.status}`)}
                    </Badge>
                  </span>
                </Td>
                <Td>{rfq.project?.name ?? ""}</Td>
                <Td>{date(rfq.neededBy)}</Td>
                <Td>
                  <bdi dir="ltr">{rfq.lineCount}</bdi>
                </Td>
                <Td>{t("answered", { answered: rfq.answeredCount, asked: rfq.vendorCount })}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
