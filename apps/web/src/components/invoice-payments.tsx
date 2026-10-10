import { formatMoney, INTL_TAG, minorToInput, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, Field, focusRing, inputClass } from "@designos/ui";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { BillingPdfButton } from "@/components/billing-pdf-button";
import {
  issueCreditNote,
  recordPayment,
  removePaymentProof,
  uploadPaymentProof,
  voidPayment,
} from "@/lib/invoice-actions";
import { PAYMENT_METHODS, type InvoicePayments as Payments } from "@/lib/invoices";

/**
 * What has been paid for an invoice (PRD M10: "mark as paid" with proof, matching by reference). Every payment
 * with its receipt number, how it came, its reference and its proof; what has arrived and what is still to come,
 * as the server worked them out; and, for whoever may bill, a form to record money, to attach a proof, and to take
 * back a payment that was recorded by mistake.
 */
export async function InvoicePayments({
  slug,
  payments,
  timezone,
  proofFailed,
  canWrite,
}: {
  slug: string;
  payments: Payments;
  /** True for someone who may bill: they attach proofs and take payments back. */
  canWrite: boolean;
  /** The workspace's time zone: "today" for a payment is its day. */
  timezone: string;
  /** True when a payment was just recorded but the proof chosen with it could not be kept. */
  proofFailed: boolean;
}) {
  const t = await getTranslations("payments");
  const locale = (await getLocale()) as Locale;
  const money = (minor: number): string => formatMoney(minor, payments.currency, locale);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  const messages: Record<string, string> = {};
  for (const key of [
    "amount",
    "dates",
    "too_many_decimals",
    "amount_invalid",
    "over_paid",
    "paid_in_future",
    "reference_used",
    "invoice_wrong_state",
    "not_a_tax_invoice",
    "payment_voided",
    "credit_too_large",
    "invoice_paid",
    "creditReason",
    "voidReason",
    "file_missing",
    "file_kind",
    "too_large",
    "too_many_files",
    "storage_unavailable",
    "generic",
  ] as const)
    messages[key] = t(`errors.${key}`);
  const base = `/t/${slug}/invoices/${payments.invoiceId}`;
  const hidden = (paymentId?: string) => (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={payments.invoiceId} />
      {paymentId ? <input type="hidden" name="paymentId" value={paymentId} /> : null}
    </>
  );

  return (
    <Card aria-labelledby="invoice-payments" className="max-w-3xl">
      <h2 id="invoice-payments" className="mb-2 text-lg font-bold text-ink">
        {t("title")}
      </h2>
      <dl className="flex max-w-xl flex-col gap-1">
        {payments.creditedMinor > 0 ? (
          <div className="flex justify-between gap-4 text-ink">
            <dt>{t("credited")}</dt>
            <dd>{money(payments.creditedMinor)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4 text-ink">
          <dt>{t("paid")}</dt>
          <dd>{money(payments.paidMinor)}</dd>
        </div>
        <div className="flex justify-between gap-4 border-t border-line pt-1">
          <dt className="font-bold text-ink">{t("outstanding")}</dt>
          <dd className="font-bold text-ink">{money(payments.outstandingMinor)}</dd>
        </div>
        {payments.retentionHeldMinor > 0 ? (
          <>
            <div className="flex justify-between gap-4 text-ink">
              <dt>{t("retentionHeld")}</dt>
              <dd>{money(payments.retentionHeldMinor)}</dd>
            </div>
            <div className="flex justify-between gap-4 text-ink">
              <dt className="font-semibold">{t("dueNow")}</dt>
              <dd className="font-semibold">{money(payments.dueNowMinor)}</dd>
            </div>
          </>
        ) : null}
      </dl>
      {proofFailed ? (
        <p role="alert" className="mt-3 rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
          {t("proofFailed")}
        </p>
      ) : null}
      {payments.items.length === 0 ? (
        <p className="mt-3 text-muted">{t("none")}</p>
      ) : (
        <ul className="mt-3 flex flex-col">
          {payments.items.map((p) => (
            <li key={p.id} className="border-t border-line py-3 first:border-t-0">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink">
                <span dir="ltr" className="font-semibold">
                  {p.receiptNumber}
                </span>
                {p.voided ? <Badge tone="bad">{t("voided")}</Badge> : null}
                <span className={`ms-auto ${p.voided ? "line-through" : "font-semibold"}`}>
                  {money(p.amountMinor)}
                </span>
              </p>
              <p className="text-sm text-muted">
                {date(p.paidOn)}
                {" · "}
                {t(`methods.${p.method}`)}
                {p.reference ? (
                  <>
                    {" · "}
                    {t("reference")}: <bdi dir="ltr">{p.reference}</bdi>
                  </>
                ) : null}
                {" · "}
                {t("by", { name: p.recordedBy ?? t("someone") })}
              </p>
              {p.notes ? (
                <p dir="auto" className="text-sm text-ink-soft">
                  {p.notes}
                </p>
              ) : null}
              {p.voided ? (
                <p className="text-sm text-ink-soft">{t("voidedBecause", { reason: p.voided.reason })}</p>
              ) : (
                <BillingPdfButton
                  slug={slug}
                  kind="receipt"
                  id={p.id}
                  invoiceId={payments.invoiceId}
                  label={t("receiptPdf")}
                  name={t("receiptPdfLabel", { number: p.receiptNumber })}
                />
              )}
              {p.proofs.length > 0 ? (
                <ul className="mt-1 flex flex-col gap-1 text-sm">
                  {p.proofs.map((file) => (
                    <li key={file.id} className="flex flex-wrap items-center gap-x-3">
                      <a
                        href={`${base}/payments/${p.id}/proofs/${file.id}`}
                        className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                      >
                        <bdi>{file.fileName}</bdi>
                      </a>
                      {canWrite ? (
                        <form action={removePaymentProof}>
                          {hidden(p.id)}
                          <input type="hidden" name="fileId" value={file.id} />
                          <button
                            type="submit"
                            className={buttonClass("ghost", "min-h-9 px-2 text-sm text-bad")}
                            aria-label={t("removeProofLabel", { name: file.fileName })}
                          >
                            {t("removeProof")}
                          </button>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {p.voided || !canWrite ? null : (
                <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
                  <details className="text-sm">
                    <summary
                      aria-label={t("attachLabel", { number: p.receiptNumber })}
                      className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}
                    >
                      {t("attach")}
                    </summary>
                    <ActionForm
                      action={uploadPaymentProof}
                      messages={messages}
                      className="mt-2 flex flex-wrap items-end gap-3"
                    >
                      {hidden(p.id)}
                      <Field label={t("proof")} htmlFor={`payment-proof-${p.id}`}>
                        <input
                          id={`payment-proof-${p.id}`}
                          name="proof"
                          type="file"
                          required
                          accept="application/pdf,image/jpeg,image/png"
                          className={`${inputClass} py-2`}
                        />
                      </Field>
                      <button type="submit" className={buttonClass("secondary")}>
                        {t("attachDo")}
                      </button>
                    </ActionForm>
                  </details>
                  <details className="text-sm">
                    <summary
                      aria-label={t("voidLabel", { number: p.receiptNumber })}
                      className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}
                    >
                      {t("void")}
                    </summary>
                    <p className="mt-2 text-ink-soft">{t("voidIntro")}</p>
                    <ActionForm action={voidPayment} messages={messages} className="mt-2 flex flex-col gap-3">
                      {hidden(p.id)}
                      <Field label={t("voidReason")} htmlFor={`payment-void-${p.id}`}>
                        <input
                          id={`payment-void-${p.id}`}
                          name="reason"
                          required
                          maxLength={1000}
                          autoComplete="off"
                          className={inputClass}
                        />
                      </Field>
                      <div>
                        <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                          {t("voidDo")}
                        </button>
                      </div>
                    </ActionForm>
                  </details>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {payments.canRecord ? (
        <>
          <h3 className="mt-5 font-semibold text-ink">{t("record.title")}</h3>
          <ActionForm
            // Empty again, with what is then outstanding, once a payment is recorded.
            key={`${String(payments.items.length)}|${String(payments.outstandingMinor)}`}
            action={recordPayment}
            messages={messages}
            className="mt-2 flex flex-col gap-3"
          >
            {hidden()}
            <div className="flex flex-wrap gap-3">
              <Field label={t("record.amount", { currency: payments.currency })} htmlFor="payment-amount">
                <input
                  id="payment-amount"
                  name="amount"
                  required
                  inputMode="decimal"
                  dir="ltr"
                  maxLength={18}
                  defaultValue={minorToInput(payments.outstandingMinor, payments.currency)}
                  autoComplete="off"
                  className={inputClass}
                />
              </Field>
              <Field label={t("record.method")} htmlFor="payment-method">
                <select id="payment-method" name="method" defaultValue="upi" className={inputClass}>
                  {PAYMENT_METHODS.map((method) => (
                    <option key={method} value={method}>
                      {t(`methods.${method}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("record.paidOn")} htmlFor="payment-paid-on">
                <input
                  id="payment-paid-on"
                  name="paidOn"
                  type="date"
                  required
                  max={today}
                  defaultValue={today}
                  className={inputClass}
                />
              </Field>
            </div>
            <Field label={t("record.reference")} htmlFor="payment-reference">
              <input
                id="payment-reference"
                name="reference"
                maxLength={100}
                dir="ltr"
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <label className="flex min-h-11 items-center gap-3 text-ink">
              <input type="checkbox" name="sameReference" className="size-5" />
              {t("record.sameReference")}
            </label>
            <Field label={t("record.notes")} htmlFor="payment-notes">
              <input
                id="payment-notes"
                name="notes"
                maxLength={1000}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <Field label={t("record.proof")} htmlFor="payment-proof-new">
              <input
                id="payment-proof-new"
                name="proof"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                className={`${inputClass} py-2`}
              />
            </Field>
            <div>
              <button type="submit" className={buttonClass("primary")}>
                {t("record.do")}
              </button>
            </div>
          </ActionForm>
        </>
      ) : null}
      {payments.credits.length > 0 ? (
        <>
          <h3 className="mt-5 font-semibold text-ink">{t("credit.title")}</h3>
          <ul className="mt-1 flex flex-col">
            {payments.credits.map((c) => (
              <li key={c.id} className="border-t border-line py-2 first:border-t-0">
                <p className="flex flex-wrap items-center gap-x-3 text-ink">
                  <span dir="ltr" className="font-semibold">
                    {c.number}
                  </span>
                  <span className="ms-auto font-semibold">{money(c.totalMinor)}</span>
                </p>
                <p className="text-sm text-muted">
                  {date(c.issueDate)}
                  {" · "}
                  {t("credit.by", { name: c.issuedBy ?? t("someone") })}
                </p>
                <p dir="auto" className="text-sm text-ink-soft">
                  {c.reason}
                </p>
                <BillingPdfButton
                  slug={slug}
                  kind="credit_note"
                  id={c.id}
                  invoiceId={payments.invoiceId}
                  label={t("credit.pdf")}
                  name={t("credit.pdfLabel", { number: c.number })}
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {payments.canCredit ? (
        <details className="mt-5 text-sm">
          <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
            {t("credit.open")}
          </summary>
          <p className="mt-2 text-ink-soft">{t("credit.intro")}</p>
          <ActionForm action={issueCreditNote} messages={messages} className="mt-2 flex flex-col gap-3">
            {hidden()}
            <Field label={t("credit.amount", { currency: payments.currency })} htmlFor="credit-amount">
              <input
                id="credit-amount"
                name="amount"
                inputMode="decimal"
                dir="ltr"
                maxLength={18}
                defaultValue={minorToInput(payments.outstandingMinor, payments.currency)}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <Field label={t("credit.reason")} htmlFor="credit-reason">
              <input
                id="credit-reason"
                name="reason"
                required
                maxLength={1000}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <div>
              <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                {t("credit.do")}
              </button>
            </div>
          </ActionForm>
        </details>
      ) : null}
    </Card>
  );
}
