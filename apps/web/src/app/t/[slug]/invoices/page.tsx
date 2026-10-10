import { formatMoney, INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  Card,
  Field,
  focusRing,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch, getMe } from "@/lib/api";
import { INVOICE_STATUS_TONE, type InvoiceStatus } from "@/lib/invoices";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("invoices"))("title") };
}

type Bucket = "not_due" | "d1_30" | "d31_60" | "d61_90" | "over_90";

interface Due {
  today: string;
  items: {
    id: string;
    number: string;
    status: InvoiceStatus;
    projectId: string;
    projectName: string;
    clientName: string;
    label: string;
    currency: string;
    dueDate: string | null;
    outstandingMinor: number;
    dueNowMinor: number;
    daysOverdue: number;
    bucket: Bucket;
  }[];
  totals: {
    currency: string;
    bucket: Bucket;
    count: number;
    outstandingMinor: number;
    dueNowMinor: number;
  }[];
}

/**
 * What is due (PRD M10: ageing). The issued invoices of the projects the reader can see that are not paid in full,
 * oldest due date first, with how long each has been due and the totals per age band. Every amount comes from the
 * API, which gets it from the engine; nothing is added up here. Below it, for those who bill: the exports for the
 * accountant, for a range of days.
 */
export default async function InvoicesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ all?: string; export?: string }>;
}) {
  const { slug } = await params;
  const asked = await searchParams;
  const all = asked.all === "1";
  const base = `/t/${slug}/invoices`;
  const returnTo = all ? `${base}?all=1` : base;
  const t = await getTranslations("invoices");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("invoices.read")) forbidden();
  const due = await apiFetch<Due>(`/invoices${all ? "?all=true" : ""}`, { tenant: slug, returnTo });
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("list.subtitle")}
        actions={
          <Link href={all ? base : `${base}?all=1`} className={buttonClass("secondary")}>
            {all ? t("list.showOpen") : t("list.showAll")}
          </Link>
        }
      />
      {due.totals.length > 0 ? (
        <ul aria-label={t("list.bands.title")} className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {due.totals.map((band) => (
            <li key={`${band.currency}-${band.bucket}`}>
              <Card className={band.bucket === "not_due" ? undefined : "border-warn"}>
                <p className="text-sm font-semibold text-muted">{t(`list.bands.${band.bucket}`)}</p>
                <p className="text-lg font-bold text-ink">
                  {formatMoney(band.outstandingMinor, band.currency, locale)}
                </p>
                <p className="text-sm text-muted">{t("list.count", { count: band.count })}</p>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
      {due.items.length === 0 ? (
        <p className="text-muted">{t("list.none")}</p>
      ) : (
        <Table caption={t("list.caption")}>
          <thead>
            <tr>
              <Th>{t("list.invoice")}</Th>
              <Th>{t("list.client")}</Th>
              <Th>{t("list.due")}</Th>
              <Th>{t("list.overdue")}</Th>
              <Th>{t("list.outstanding")}</Th>
            </tr>
          </thead>
          <tbody>
            {due.items.map((invoice) => (
              <tr key={invoice.id}>
                <Td>
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`${base}/${invoice.id}`}
                      className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                    >
                      <bdi dir="ltr">{invoice.number}</bdi>
                    </Link>
                    <Badge tone={INVOICE_STATUS_TONE[invoice.status]}>
                      {t(`statuses.${invoice.status}`)}
                    </Badge>
                  </span>
                  <span className="block text-sm text-muted">{invoice.label}</span>
                </Td>
                <Td>
                  {invoice.clientName}
                  <Link
                    href={`/t/${slug}/projects/${invoice.projectId}`}
                    className={`block rounded text-sm text-muted underline-offset-4 hover:underline ${focusRing}`}
                  >
                    {invoice.projectName}
                  </Link>
                </Td>
                <Td>{date(invoice.dueDate)}</Td>
                <Td>
                  {invoice.daysOverdue > 0 ? (
                    <span className="font-semibold text-bad">
                      {t("list.days", { days: invoice.daysOverdue })}
                    </span>
                  ) : (
                    <span className="text-muted">{t("list.notDue")}</span>
                  )}
                </Td>
                <Td>
                  {formatMoney(invoice.outstandingMinor, invoice.currency, locale)}
                  {invoice.dueNowMinor !== invoice.outstandingMinor ? (
                    <span className="block text-sm text-muted">
                      {t("list.dueNow", {
                        amount: formatMoney(invoice.dueNowMinor, invoice.currency, locale),
                      })}
                    </span>
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {me.permissions.includes("invoices.write") ? (
        <Card aria-labelledby="invoices-export" className="mt-8 flex max-w-3xl flex-col gap-3">
          <h2 id="invoices-export" className="text-lg font-bold text-ink">
            {t("export.title")}
          </h2>
          <p className="text-ink-soft">{t("export.intro")}</p>
          {asked.export === "range" ? (
            <p role="alert" className="rounded-lg bg-bad-tint p-3 font-semibold text-bad">
              {t("export.range")}
            </p>
          ) : null}
          {/* A plain form: each button asks for one file, which the browser saves. */}
          <form method="get" action={`${base}/export`} className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-3">
              <Field label={t("export.from")} htmlFor="export-from">
                <input
                  id="export-from"
                  name="from"
                  type="date"
                  required
                  defaultValue={`${due.today.slice(0, 8)}01`}
                  className={inputClass}
                />
              </Field>
              <Field label={t("export.to")} htmlFor="export-to">
                <input
                  id="export-to"
                  name="to"
                  type="date"
                  required
                  defaultValue={due.today}
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="flex flex-wrap gap-3">
              <button type="submit" name="kind" value="invoices" className={buttonClass("secondary")}>
                {t("export.invoices")}
              </button>
              <button type="submit" name="kind" value="payments" className={buttonClass("secondary")}>
                {t("export.payments")}
              </button>
              <button type="submit" name="kind" value="tally" className={buttonClass("secondary")}>
                {t("export.tally")}
              </button>
            </div>
          </form>
          {me.permissions.includes("tenant.settings.update") ? (
            <p className="text-sm text-muted">
              <Link
                href={`/t/${slug}/settings/billing`}
                className={`rounded underline underline-offset-4 ${focusRing}`}
              >
                {t("export.ledgers")}
              </Link>
            </p>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}
