import { formatMoney, INTL_TAG, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { InvoicePayments } from "@/components/invoice-payments";
import { InvoicePdf } from "@/components/invoice-pdf";
import { apiFetch, getMe } from "@/lib/api";
import { cancelInvoice, deleteInvoice, issueInvoice } from "@/lib/invoice-actions";
import { INVOICE_STATUS_TONE, type Invoice, type InvoicePayments as Payments } from "@/lib/invoices";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("invoices"))("title") };
}

interface Billing {
  settings: { dueDays: number };
  missing: ("taxNumber" | "payment" | "serviceCode")[];
}

/**
 * One invoice (PRD M10): a proforma or a tax invoice for a milestone of a contract. Its amounts are that
 * milestone's share of the contract, worked out by the engine on the server; nothing is added up here. A draft has
 * no number yet; issuing it gives it one and fixes what it says. What can be done next is offered as the API
 * allows it.
 */
export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ proof?: string }>;
}) {
  const { slug, id } = await params;
  const { proof } = await searchParams;
  const returnTo = `/t/${slug}/invoices/${id}`;
  const t = await getTranslations("invoices");
  const tq = await getTranslations("quotes");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const invoice = await apiFetch<Invoice>(`/invoices/${encodeURIComponent(id)}`, { tenant: slug, returnTo });
  const project = await apiFetch<{ id: string; name: string; client: { name: string } }>(
    `/projects/${invoice.projectId}`,
    { tenant: slug, returnTo },
  );
  const draft = invoice.status === "draft";
  // What the document would lack, for whoever is about to issue it.
  const billing =
    draft && me.permissions.includes("invoices.read")
      ? await apiFetch<Billing>("/billing-settings", { tenant: slug, returnTo })
      : null;
  // Money is recorded against an issued tax invoice.
  const payments =
    invoice.kind === "tax_invoice" && invoice.details
      ? await apiFetch<Payments>(`/invoices/${invoice.id}/payments`, { tenant: slug, returnTo })
      : null;
  const money = (minor: number): string => formatMoney(minor, invoice.currency, locale);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: invoice.timezone });
  const on = (iso: string | null): string => (iso ? when.format(new Date(iso)) : "");
  const by = (name: string | null): string => name ?? t("history.someone");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: invoice.timezone }).format(new Date());
  const can = (step: Invoice["actions"][number]): boolean => invoice.actions.includes(step);
  const messages: Record<string, string> = {};
  for (const key of [
    "invoice_wrong_state",
    "issue_in_future",
    "due_before_issue",
    "number_too_long",
    "needs_credit_note",
    "dates",
    "buyerTaxNumber",
    "reason",
    "generic",
  ] as const)
    messages[key] = t(`errors.${key}`);
  const d = invoice.details;
  const h = invoice.history;
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={invoice.id} />
    </>
  );
  const title = `${invoice.number ?? t(`draftOf.${invoice.kind}`)}: ${invoice.label}`;

  return (
    <>
      <PageHeader
        title={title}
        description={`${project.client.name} · ${project.name}`}
        actions={
          <>
            <Link href={`/t/${slug}/contracts/${invoice.contractId}`} className={buttonClass("secondary")}>
              {t("openContract", { number: invoice.contractNumber })}
            </Link>
            <Link href={`/t/${slug}/projects/${project.id}`} className={buttonClass("ghost")}>
              {t("back")}
            </Link>
          </>
        }
      />
      <p className="mb-6 flex flex-wrap items-center gap-2">
        <Badge tone={INVOICE_STATUS_TONE[invoice.status]}>{t(`statuses.${invoice.status}`)}</Badge>
        <Badge>{t(`kinds.${invoice.kind}`)}</Badge>
      </p>
      <div className="flex flex-col gap-6">
        {draft && billing && billing.missing.length > 0 ? (
          <div role="note" className="max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
            <p className="font-semibold">{t("missing.title")}</p>
            <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
              {billing.missing.map((what) => (
                <li key={what}>{t(`missing.${what}`)}</li>
              ))}
            </ul>
            {me.permissions.includes("tenant.settings.update") ? (
              <p className="mt-2">
                <Link
                  href={`/t/${slug}/settings/billing`}
                  className={`rounded font-semibold underline underline-offset-4 ${focusRing}`}
                >
                  {t("missing.open")}
                </Link>
              </p>
            ) : (
              <p className="mt-2">{t("missing.ask")}</p>
            )}
          </div>
        ) : null}

        <Card aria-labelledby="invoice-amounts" className="max-w-xl">
          <h2 id="invoice-amounts" className="mb-2 text-lg font-bold text-ink">
            {t("amounts.title")}
          </h2>
          <dl className="flex flex-col gap-1">
            {[
              [t("amounts.taxable"), money(invoice.amounts.taxableMinor)] as const,
              ...invoice.amounts.groups.flatMap((g) =>
                g.components.map(
                  (c) =>
                    [
                      `${tq.has(`taxNames.${c.name}`) ? tq(`taxNames.${c.name}`) : c.name} ${c.rate}%`,
                      money(c.amountMinor),
                    ] as const,
                ),
              ),
              ...(invoice.amounts.roundingMinor !== 0
                ? [[t("amounts.rounding"), money(invoice.amounts.roundingMinor)] as const]
                : []),
            ].map(([label, value], i) => (
              <div key={i} className="flex justify-between gap-4 text-ink">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            <div className="mt-1 flex justify-between gap-4 border-t border-line pt-2">
              <dt className="font-bold text-ink">{t("amounts.total")}</dt>
              <dd className="font-bold text-ink">{money(invoice.totalMinor)}</dd>
            </div>
            {invoice.retentionHeldMinor > 0 ? (
              <>
                <div className="flex justify-between gap-4 text-ink">
                  <dt>{t("amounts.retentionHeld")}</dt>
                  <dd>{money(-invoice.retentionHeldMinor)}</dd>
                </div>
                <div className="flex justify-between gap-4 text-ink">
                  <dt className="font-semibold">{t("amounts.payableNow")}</dt>
                  <dd className="font-semibold">{money(invoice.payableNowMinor)}</dd>
                </div>
              </>
            ) : null}
          </dl>
          <p className="mt-3 text-sm text-muted">{t("amounts.words")}</p>
          <p className="text-ink">{invoice.amountInWords}</p>
        </Card>

        {d ? (
          <Card aria-labelledby="invoice-says" className="max-w-3xl">
            <h2 id="invoice-says" className="mb-2 text-lg font-bold text-ink">
              {t("says.title")}
            </h2>
            <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {[
                [t("says.issueDate"), date(invoice.issueDate)],
                [t("says.dueDate"), date(invoice.dueDate)],
                [t("says.from"), [d.seller.name, d.seller.address].filter(Boolean).join(", ")],
                [t("says.fromTax"), d.seller.taxNumber ?? ""],
                [t("says.to"), [d.buyer.name, ...d.buyer.lines].join(", ")],
                [t("says.toTax"), d.buyer.taxNumber ?? ""],
                [t("says.placeOfSupply"), d.placeOfSupply ?? ""],
                [t("says.serviceCode"), d.serviceCode ?? ""],
                [t("says.upi"), d.upi ? `${d.upi.address} (${d.upi.payeeName})` : ""],
                [
                  t("says.bank"),
                  d.bank
                    ? [d.bank.accountName, d.bank.accountNumber, d.bank.bankName, d.bank.branch, d.bank.code]
                        .filter(Boolean)
                        .join(", ")
                    : "",
                ],
                [t("says.notes"), invoice.notes ?? ""],
              ]
                .filter(([, value]) => value !== "")
                .map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-sm font-semibold text-muted">{label}</dt>
                    <dd dir="auto" className="whitespace-pre-line text-ink">
                      {value}
                    </dd>
                  </div>
                ))}
            </dl>
            {invoice.upiUri ? <p className="mt-3 text-sm text-muted">{t("says.qr")}</p> : null}
          </Card>
        ) : null}

        <Card aria-labelledby="invoice-history" className="max-w-3xl">
          <h2 id="invoice-history" className="mb-2 text-lg font-bold text-ink">
            {t("history.title")}
          </h2>
          <ul className="flex flex-col gap-1 text-ink">
            <li>{t("history.created", { name: by(h.createdBy), date: on(h.createdAt) })}</li>
            {h.issuedAt ? (
              <li>{t("history.issued", { name: by(h.issuedBy), date: on(h.issuedAt) })}</li>
            ) : null}
            {h.cancelledAt ? (
              <li>
                {t("history.cancelled", { name: by(h.cancelledBy), date: on(h.cancelledAt) })}
                {h.cancelReason ? (
                  <span className="block text-sm text-ink-soft">
                    {t("history.reason", { reason: h.cancelReason })}
                  </span>
                ) : null}
              </li>
            ) : null}
          </ul>
        </Card>

        {payments ? (
          <InvoicePayments
            slug={slug}
            payments={payments}
            timezone={invoice.timezone}
            proofFailed={proof === "failed"}
            canWrite={me.permissions.includes("invoices.write")}
          />
        ) : null}

        {d && invoice.status !== "cancelled" ? (
          <div className="max-w-3xl">
            <InvoicePdf slug={slug} invoiceId={invoice.id} />
          </div>
        ) : null}

        {can("issue") ? (
          <Card aria-labelledby="invoice-issue" className="max-w-3xl">
            <h2 id="invoice-issue" className="mb-2 text-lg font-bold text-ink">
              {t("issue.title")}
            </h2>
            <p className="text-ink-soft">{t("issue.intro")}</p>
            <ActionForm action={issueInvoice} messages={messages} className="mt-3 flex flex-col gap-3">
              {hidden}
              <div className="flex flex-wrap gap-3">
                <Field label={t("issue.issueDate")} htmlFor="invoice-issue-date">
                  <input
                    id="invoice-issue-date"
                    name="issueDate"
                    type="date"
                    required
                    max={today}
                    defaultValue={today}
                    className={inputClass}
                  />
                </Field>
                <Field label={t("issue.dueDate")} htmlFor="invoice-due-date">
                  <input id="invoice-due-date" name="dueDate" type="date" className={inputClass} />
                </Field>
              </div>
              {billing ? (
                <p className="text-sm text-muted">{t("issue.dueHint", { days: billing.settings.dueDays })}</p>
              ) : null}
              <Field label={t("issue.buyerTaxNumber")} htmlFor="invoice-buyer-tax">
                <input
                  id="invoice-buyer-tax"
                  name="buyerTaxNumber"
                  maxLength={20}
                  dir="ltr"
                  autoComplete="off"
                  className={inputClass}
                />
              </Field>
              <Field label={t("issue.notes")} htmlFor="invoice-notes">
                <textarea
                  id="invoice-notes"
                  name="notes"
                  rows={2}
                  maxLength={2000}
                  className={`${inputClass} py-2`}
                />
              </Field>
              <div>
                <button type="submit" className={buttonClass("primary")}>
                  {t("issue.do")}
                </button>
              </div>
            </ActionForm>
          </Card>
        ) : null}
      </div>

      {can("cancel") ? (
        <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
            {t("cancel.title")}
          </summary>
          <p className="mt-3 text-ink-soft">{t("cancel.intro")}</p>
          <ActionForm action={cancelInvoice} messages={messages} className="mt-4 flex flex-col gap-3">
            {hidden}
            <Field label={t("cancel.reason")} htmlFor="invoice-cancel-reason">
              <textarea
                id="invoice-cancel-reason"
                name="reason"
                required
                rows={2}
                maxLength={1000}
                className={`${inputClass} py-2`}
              />
            </Field>
            <div>
              <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                {t("cancel.do")}
              </button>
            </div>
          </ActionForm>
        </details>
      ) : null}
      {can("delete") ? (
        <details className="mt-7 max-w-3xl rounded-xl border border-line bg-surface p-5">
          <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
            {t("remove.title")}
          </summary>
          <p className="mt-3 text-ink-soft">{t("remove.intro")}</p>
          <form action={deleteInvoice} className="mt-4">
            {hidden}
            <input type="hidden" name="contractId" value={invoice.contractId} />
            <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
              {t("remove.do")}
            </button>
          </form>
        </details>
      ) : null}
    </>
  );
}
