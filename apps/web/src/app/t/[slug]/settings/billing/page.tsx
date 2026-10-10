import { INTL_TAG, type Locale } from "@designos/i18n";
import { buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { saveBillingSettings } from "@/lib/billing-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("billing"))("title") };
}

interface Billing {
  settings: {
    taxNumber: string | null;
    serviceCode: string | null;
    upi: { address: string; payeeName: string } | null;
    bank: {
      accountName: string;
      accountNumber: string;
      bankName: string;
      branch: string | null;
      code: string | null;
    } | null;
    prefixes: { tax_invoice: string; proforma: string; receipt: string; credit_note: string };
    contractPrefix: string;
    dueDays: number;
    financialYearStartMonth: number | null;
    ledgers: { sales: string; cgst: string; sgst: string; igst: string; vat: string; rounding: string };
  };
  financialYearStartMonth: number;
  missing: ("taxNumber" | "payment" | "serviceCode")[];
}

const ERRORS = [
  "taxNumber",
  "serviceCode",
  "upi",
  "upiBoth",
  "bankAll",
  "bankNumber",
  "bankCode",
  "prefix",
  "dueDays",
  "ledger",
  "generic",
] as const;

/**
 * Billing settings (Phase 4 S5): the firm's tax number, how it is paid, how its documents are numbered, when an
 * invoice falls due, and what the accounting program calls the ledgers an export posts to. Invoices and contracts take these from here. Nothing is required: what is empty is left off
 * the documents, and this page says what an invoice would lack. Only someone who looks after the workspace's
 * settings changes them.
 */
export default async function BillingSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug } = await params;
  const { saved } = await searchParams;
  const returnTo = `/t/${slug}/settings/billing`;
  const t = await getTranslations("billing");
  const tp = await getTranslations("pipeline");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("tenant.settings.update")) forbidden();
  const data = await apiFetch<Billing>("/billing-settings", { tenant: slug, returnTo });
  const s = data.settings;
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const monthName = new Intl.DateTimeFormat(INTL_TAG[locale], { month: "long", timeZone: "UTC" });
  const month = (n: number): string => monthName.format(new Date(Date.UTC(2026, n - 1, 1)));
  const text = (
    name: string,
    label: string,
    value: string | null,
    o: { max: number; ltr?: boolean; required?: boolean; narrow?: boolean },
  ) => (
    <Field label={label} htmlFor={`billing-${name}`}>
      <input
        id={`billing-${name}`}
        name={name}
        maxLength={o.max}
        defaultValue={value ?? ""}
        autoComplete="off"
        {...(o.ltr ? { dir: "ltr" as const } : {})}
        {...(o.required ? { required: true } : {})}
        className={o.narrow ? `${inputClass} w-36` : inputClass}
      />
    </Field>
  );

  return (
    <>
      <Link
        href={`/t/${slug}/settings`}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {tp("back")}
      </Link>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {saved ? (
        <p role="status" className="mb-6 max-w-3xl rounded-lg bg-good-tint p-3 font-semibold text-good">
          {t("saved")}
        </p>
      ) : null}
      {data.missing.length > 0 ? (
        <div role="note" className="mb-6 max-w-3xl rounded-lg border border-warn bg-warn-tint p-3 text-ink">
          <p className="font-semibold">{t("missing.title")}</p>
          <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
            {data.missing.map((what) => (
              <li key={what}>{t(`missing.${what}`)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <ActionForm
        // Starts afresh with what was saved; keeps what was typed when it was refused.
        key={JSON.stringify(s)}
        action={saveBillingSettings}
        messages={messages}
        className="flex max-w-3xl flex-col gap-6"
      >
        <input type="hidden" name="slug" value={slug} />
        <Card aria-labelledby="billing-tax" className="flex flex-col gap-3">
          <h2 id="billing-tax" className="text-lg font-bold text-ink">
            {t("tax.title")}
          </h2>
          {text("taxNumber", t("tax.number"), s.taxNumber, { max: 20, ltr: true })}
          {text("serviceCode", t("tax.serviceCode"), s.serviceCode, { max: 8, ltr: true, narrow: true })}
        </Card>

        <Card aria-labelledby="billing-pay" className="flex flex-col gap-3">
          <h2 id="billing-pay" className="text-lg font-bold text-ink">
            {t("pay.title")}
          </h2>
          <p className="text-ink-soft">{t("pay.intro")}</p>
          <h3 className="font-semibold text-ink">{t("pay.upi")}</h3>
          {text("upiAddress", t("pay.upiAddress"), s.upi?.address ?? null, { max: 320, ltr: true })}
          {text("upiName", t("pay.upiName"), s.upi?.payeeName ?? null, { max: 100 })}
          <h3 className="mt-2 font-semibold text-ink">{t("pay.bank")}</h3>
          {text("bankAccountName", t("pay.accountName"), s.bank?.accountName ?? null, { max: 100 })}
          {text("bankAccountNumber", t("pay.accountNumber"), s.bank?.accountNumber ?? null, {
            max: 40,
            ltr: true,
          })}
          {text("bankName", t("pay.bankName"), s.bank?.bankName ?? null, { max: 100 })}
          {text("bankBranch", t("pay.branch"), s.bank?.branch ?? null, { max: 100 })}
          {text("bankCode", t("pay.code"), s.bank?.code ?? null, { max: 20, ltr: true, narrow: true })}
        </Card>

        <Card aria-labelledby="billing-numbers" className="flex flex-col gap-3">
          <h2 id="billing-numbers" className="text-lg font-bold text-ink">
            {t("numbers.title")}
          </h2>
          <p className="text-ink-soft">{t("numbers.intro")}</p>
          <div className="flex flex-wrap gap-3">
            {text("prefixTaxInvoice", t("numbers.tax_invoice"), s.prefixes.tax_invoice, {
              max: 6,
              ltr: true,
              required: true,
              narrow: true,
            })}
            {text("prefixProforma", t("numbers.proforma"), s.prefixes.proforma, {
              max: 6,
              ltr: true,
              required: true,
              narrow: true,
            })}
            {text("prefixReceipt", t("numbers.receipt"), s.prefixes.receipt, {
              max: 6,
              ltr: true,
              required: true,
              narrow: true,
            })}
            {text("prefixCreditNote", t("numbers.credit_note"), s.prefixes.credit_note, {
              max: 6,
              ltr: true,
              required: true,
              narrow: true,
            })}
            {text("contractPrefix", t("numbers.contract"), s.contractPrefix, {
              max: 8,
              ltr: true,
              required: true,
              narrow: true,
            })}
          </div>
          <Field label={t("numbers.yearStart")} htmlFor="billing-year-start">
            <select
              id="billing-year-start"
              name="financialYearStartMonth"
              defaultValue={s.financialYearStartMonth === null ? "" : String(s.financialYearStartMonth)}
              className={inputClass}
            >
              <option value="">
                {t("numbers.yearStartDefault", { month: month(data.financialYearStartMonth) })}
              </option>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {month(n)}
                </option>
              ))}
            </select>
          </Field>
          {text("dueDays", t("numbers.dueDays"), String(s.dueDays), {
            max: 3,
            ltr: true,
            required: true,
            narrow: true,
          })}
        </Card>

        <Card aria-labelledby="billing-ledgers" className="flex flex-col gap-3">
          <h2 id="billing-ledgers" className="text-lg font-bold text-ink">
            {t("ledgers.title")}
          </h2>
          <p className="text-ink-soft">{t("ledgers.intro")}</p>
          {text("ledgerSales", t("ledgers.sales"), s.ledgers.sales, { max: 100, required: true })}
          {text("ledgerCgst", t("ledgers.cgst"), s.ledgers.cgst, { max: 100, required: true })}
          {text("ledgerSgst", t("ledgers.sgst"), s.ledgers.sgst, { max: 100, required: true })}
          {text("ledgerIgst", t("ledgers.igst"), s.ledgers.igst, { max: 100, required: true })}
          {text("ledgerVat", t("ledgers.vat"), s.ledgers.vat, { max: 100, required: true })}
          {text("ledgerRounding", t("ledgers.rounding"), s.ledgers.rounding, { max: 100, required: true })}
        </Card>
        <div>
          <button type="submit" className={buttonClass("primary")}>
            {t("save")}
          </button>
        </div>
      </ActionForm>
    </>
  );
}
