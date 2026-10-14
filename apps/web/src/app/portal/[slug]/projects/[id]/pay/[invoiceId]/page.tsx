import { INTL_TAG, type Locale } from "@designos/i18n";
import { formatMoney } from "@designos/i18n/money";
import { buttonClass, Card, DescriptionList, focusRing } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { portalCall, SLUG } from "@/lib/portal";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** How to pay an invoice, as the API gives it (`GET /public/portal/projects/:id/invoices/:invoiceId/pay`). */
interface PayView {
  number: string;
  label: string;
  currency: string;
  outstandingMinor: number;
  dueNowMinor: number;
  dueDate: string | null;
  upi: { uri: string; qr: string; address: string; payeeName: string } | null;
  bank: {
    accountName: string;
    accountNumber: string;
    bankName: string;
    branch?: string | null;
    code?: string | null;
  } | null;
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("portal.pay"))("link"), robots: { index: false } };
}

/**
 * How a client pays an invoice (PRD M6 "pay (UPI QR / bank transfer details)"; Phase 3 S9). The portal takes no
 * money: it shows what is due now and the ways the invoice named when it was issued, with a UPI request made
 * out for exactly that amount. The amount, the request and its QR code all come from the API; nothing is worked
 * out here.
 */
export default async function PortalPayPage({
  params,
}: {
  params: Promise<{ slug: string; id: string; invoiceId: string }>;
}) {
  const { slug, id, invoiceId } = await params;
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(invoiceId)) notFound();
  const project = `/portal/${slug}/projects/${id}`;
  const answer = await portalCall(slug, `/projects/${id}/invoices/${invoiceId}/pay`);
  if (answer?.status !== 200) {
    if (answer?.status === 404) notFound();
    redirect(`/portal/${slug}`);
  }
  const pay = answer.body as PayView;
  const t = await getTranslations("portal.pay");
  const locale = (await getLocale()) as Locale;
  const amount = formatMoney(pay.dueNowMinor, pay.currency, locale);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  // Only a request of our own making is ever put behind the button or into the picture.
  const upi =
    pay.upi && pay.upi.uri.startsWith("upi://pay?") && pay.upi.qr.startsWith("data:image/svg+xml;base64,")
      ? pay.upi
      : null;
  return (
    <main id="main" className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p>
            <Link
              href={project}
              className={`rounded text-ink-soft underline underline-offset-4 ${focusRing}`}
            >
              {t("back")}
            </Link>
          </p>
          <h1 className="mt-2 text-[1.75rem] leading-tight font-bold tracking-tight text-ink">
            {t("title", { number: pay.number })}
          </h1>
          <p className="mt-1 text-muted">{pay.label}</p>
        </div>
        <LanguageSwitcher />
      </div>
      {pay.dueNowMinor <= 0 ? (
        <p className="rounded-lg bg-good-tint p-3 font-semibold text-good">{t("nothingDue")}</p>
      ) : (
        <div className="flex flex-col gap-6">
          <p data-due-now className="text-xl font-bold text-ink">
            {t("dueNow", { amount })}
            {pay.dueDate ? (
              <span className="block text-base font-normal text-ink-soft">
                {t("dueOn", { date: day.format(new Date(`${pay.dueDate}T00:00:00Z`)) })}
              </span>
            ) : null}
          </p>
          {upi ? (
            <Card aria-labelledby="pay-upi" className="flex flex-col gap-3">
              <h2 id="pay-upi" className="text-lg font-bold text-ink">
                {t("upi.heading")}
              </h2>
              <p className="text-ink-soft">{t("upi.scan")}</p>
              <img
                src={upi.qr}
                alt={t("upi.alt", { amount })}
                width={220}
                height={220}
                className="self-start rounded-lg border border-line p-2"
                // A code is read dark on light whatever the page's theme: its quiet zone stays white.
                style={{ backgroundColor: "#ffffff" }}
              />
              <p>
                <a href={upi.uri} className={buttonClass("primary")}>
                  {t("upi.open")}
                </a>
              </p>
              <DescriptionList
                items={[
                  { label: t("upi.id"), value: <bdi dir="ltr">{upi.address}</bdi> },
                  { label: t("upi.payee"), value: upi.payeeName },
                ]}
              />
            </Card>
          ) : null}
          {pay.bank ? (
            <Card aria-labelledby="pay-bank" className="flex flex-col gap-3">
              <h2 id="pay-bank" className="text-lg font-bold text-ink">
                {t("bank.heading")}
              </h2>
              <DescriptionList
                items={[
                  { label: t("bank.accountName"), value: pay.bank.accountName },
                  { label: t("bank.accountNumber"), value: <bdi dir="ltr">{pay.bank.accountNumber}</bdi> },
                  {
                    label: t("bank.bankName"),
                    value: [pay.bank.bankName, pay.bank.branch].filter(Boolean).join(", "),
                  },
                  ...(pay.bank.code
                    ? [{ label: t("bank.code"), value: <bdi dir="ltr">{pay.bank.code}</bdi> }]
                    : []),
                  { label: t("bank.reference"), value: <bdi dir="ltr">{pay.number}</bdi> },
                ]}
              />
            </Card>
          ) : null}
          {!upi && !pay.bank ? <p className="text-ink">{t("noWay")}</p> : null}
          <p className="text-sm text-ink-soft">{t("after")}</p>
        </div>
      )}
    </main>
  );
}
