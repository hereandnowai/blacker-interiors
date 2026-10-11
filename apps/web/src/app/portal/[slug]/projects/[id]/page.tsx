import { INTL_TAG, type Locale } from "@designos/i18n";
import { formatMoney } from "@designos/i18n/money";
import { buttonClass, Card, focusRing, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { portalCall, SLUG } from "@/lib/portal";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A project as its client sees it (`GET /public/portal/projects/:id`). */
interface PortalProject {
  project: { id: string; name: string; status: string; since: string };
  quotes: {
    id: string;
    number: string;
    title: string | null;
    versionNo: number;
    status: string;
    issueDate: string | null;
    validUntil: string | null;
    currency: string;
    amountMinor: number;
    pdf: boolean;
  }[];
  designs: { id: string; name: string; version: number; decision: "approved" | "changes_requested" | null }[];
  invoices: {
    id: string;
    number: string;
    label: string;
    status: string;
    issueDate: string;
    dueDate: string | null;
    currency: string;
    totalMinor: number;
    creditedMinor: number;
    paidMinor: number;
    outstandingMinor: number;
    dueNowMinor: number;
    pdf: boolean;
  }[];
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("portal.home"))("projects"), robots: { index: false } };
}

/**
 * One project in the client's own page (PRD M6; Phase 3 S9): the quotes that went out to them and their
 * invoices, with what is still to pay, and the PDFs. Nothing is added up here: every amount comes from the API
 * as it was kept or worked out there. Without a session the client is sent to the portal's front page, which
 * says how to get in.
 */
export default async function PortalProjectPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const home = `/portal/${slug}`;
  const answer = await portalCall(slug, `/projects/${id}`);
  if (answer?.status !== 200) {
    if (answer?.status === 404) notFound();
    redirect(home);
  }
  const { project, quotes, invoices, designs } = answer.body as PortalProject;
  const t = await getTranslations("portal.project");
  const tpay = await getTranslations("portal.pay");
  const td = await getTranslations("portal.design");
  const locale = (await getLocale()) as Locale;
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (value: string | null): string =>
    value ? day.format(new Date(`${value}T00:00:00Z`)) : t("notSet");
  const base = `${home}/projects/${project.id}`;
  const download = (href: string, what: string) => (
    <a
      href={`${href}?locale=${locale}`}
      aria-label={t("pdfOf", { what })}
      className={buttonClass("secondary")}
    >
      {t("pdf")}
    </a>
  );
  return (
    <main id="main" className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p>
            <Link href={home} className={`rounded text-ink-soft underline underline-offset-4 ${focusRing}`}>
              {t("back")}
            </Link>
          </p>
          <h1 className="mt-2 text-[1.75rem] leading-tight font-bold tracking-tight text-ink">
            <bdi>{project.name}</bdi>
          </h1>
        </div>
        <LanguageSwitcher />
      </div>
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="portal-designs">
          <h2 id="portal-designs" className="mb-3 text-lg font-bold text-ink">
            {td("title")}
          </h2>
          {designs.length === 0 ? (
            <p className="text-muted">{td("none")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {designs.map((design) => (
                <li
                  key={design.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3"
                >
                  <Link
                    href={`${base}/designs/${design.id}`}
                    aria-label={td("open", { name: design.name })}
                    className={`inline-flex min-h-11 items-center rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                  >
                    <bdi>{design.name}</bdi>
                  </Link>
                  <span className="text-ink-soft">
                    {td("version", { version: design.version })}
                    {" · "}
                    {td(
                      design.decision === "approved"
                        ? "approved"
                        : design.decision === "changes_requested"
                          ? "changes"
                          : "waiting",
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card aria-labelledby="portal-quotes">
          <h2 id="portal-quotes" className="mb-3 text-lg font-bold text-ink">
            {t("quotes.title")}
          </h2>
          {quotes.length === 0 ? (
            <p className="text-muted">{t("quotes.none")}</p>
          ) : (
            <Table caption={t("quotes.caption")}>
              <thead>
                <tr>
                  <Th scope="col">{t("quotes.quote")}</Th>
                  <Th scope="col">{t("quotes.date")}</Th>
                  <Th scope="col">{t("quotes.validUntil")}</Th>
                  <Th scope="col" className="text-end">
                    {t("quotes.amount")}
                  </Th>
                  <Th scope="col">{t("quotes.status")}</Th>
                  <Th scope="col">
                    <span className="sr-only">{t("pdf")}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((quote) => (
                  <tr key={quote.id}>
                    <Th scope="row">
                      <bdi dir="ltr">{quote.number}</bdi>
                      {quote.title ? (
                        <span className="block font-normal text-ink-soft">{quote.title}</span>
                      ) : null}
                    </Th>
                    <Td>{date(quote.issueDate)}</Td>
                    <Td>{date(quote.validUntil)}</Td>
                    <Td className="text-end tabular-nums">
                      {formatMoney(quote.amountMinor, quote.currency, locale)}
                    </Td>
                    <Td>
                      {t.has(`quotes.statuses.${quote.status}`) ? t(`quotes.statuses.${quote.status}`) : ""}
                    </Td>
                    <Td>
                      {quote.pdf ? (
                        download(`${base}/quote/${quote.id}`, quote.number)
                      ) : (
                        <span className="text-sm text-muted">{t("noPdf")}</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <Card aria-labelledby="portal-invoices">
          <h2 id="portal-invoices" className="mb-3 text-lg font-bold text-ink">
            {t("invoices.title")}
          </h2>
          {invoices.length === 0 ? (
            <p className="text-muted">{t("invoices.none")}</p>
          ) : (
            <Table caption={t("invoices.caption")}>
              <thead>
                <tr>
                  <Th scope="col">{t("invoices.invoice")}</Th>
                  <Th scope="col">{t("invoices.date")}</Th>
                  <Th scope="col">{t("invoices.due")}</Th>
                  <Th scope="col" className="text-end">
                    {t("invoices.amount")}
                  </Th>
                  <Th scope="col" className="text-end">
                    {t("invoices.paid")}
                  </Th>
                  <Th scope="col" className="text-end">
                    {t("invoices.toPay")}
                  </Th>
                  <Th scope="col">
                    <span className="sr-only">{t("pdf")}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <Th scope="row">
                      <bdi dir="ltr">{invoice.number}</bdi>
                      <span className="block font-normal text-ink-soft">{invoice.label}</span>
                    </Th>
                    <Td>{date(invoice.issueDate)}</Td>
                    <Td>{date(invoice.dueDate)}</Td>
                    <Td className="text-end tabular-nums">
                      {formatMoney(invoice.totalMinor, invoice.currency, locale)}
                    </Td>
                    <Td className="text-end tabular-nums">
                      {formatMoney(invoice.paidMinor, invoice.currency, locale)}
                    </Td>
                    <Td className="text-end font-semibold tabular-nums">
                      {invoice.outstandingMinor > 0
                        ? formatMoney(invoice.outstandingMinor, invoice.currency, locale)
                        : t("invoices.paidInFull")}
                      {invoice.dueNowMinor > 0 ? (
                        <Link
                          href={`${base}/pay/${invoice.id}`}
                          aria-label={tpay("linkOf", { number: invoice.number })}
                          className={`mt-1 block rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                        >
                          {tpay("link")}
                        </Link>
                      ) : null}
                    </Td>
                    <Td>
                      {invoice.pdf ? (
                        download(`${base}/invoice/${invoice.id}`, invoice.number)
                      ) : (
                        <span className="text-sm text-muted">{t("noPdf")}</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </main>
  );
}
