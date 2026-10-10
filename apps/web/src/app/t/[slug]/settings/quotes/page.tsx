import { buttonClass, Card, Field, focusRing, inputClass, PageHeader } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { saveQuoteSettings } from "@/lib/quote-settings-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("quoteSettings"))("title") };
}

interface QuoteSettings {
  numberPrefix: string;
  validityDays: number;
  discountLimits: { writer: string; approver: string };
  marginLimits: { line: string; quote: string };
}

const ERRORS = ["prefix", "days", "percent", "limits", "generic"] as const;

/**
 * What a workspace sets about its quotes (Phase 2 S7, P2-Q4 to P2-Q7): the prefix of quote numbers, how long a new
 * quote is valid, how much discount a person may give without approval, and the margins below which a quote is
 * flagged. Only someone who looks after the workspace's settings changes them.
 */
export default async function QuoteSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug } = await params;
  const { saved } = await searchParams;
  const returnTo = `/t/${slug}/settings/quotes`;
  const t = await getTranslations("quoteSettings");
  const tp = await getTranslations("pipeline");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("tenant.settings.update")) forbidden();
  const s = await apiFetch<QuoteSettings>("/quote-settings", { tenant: slug, returnTo });
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const percent = (id: string, name: string, label: string, value: string) => (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        name={name}
        required
        inputMode="decimal"
        dir="ltr"
        maxLength={6}
        defaultValue={value}
        autoComplete="off"
        className={`${inputClass} w-32`}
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
      <ActionForm
        // Starts afresh with the saved values after a save; keeps what was typed when a save was refused.
        key={JSON.stringify(s)}
        action={saveQuoteSettings}
        messages={messages}
        className="flex max-w-3xl flex-col gap-6"
      >
        <input type="hidden" name="slug" value={slug} />
        <Card aria-labelledby="qs-numbering" className="flex flex-col gap-4">
          <h2 id="qs-numbering" className="text-lg font-bold text-ink">
            {t("numbering")}
          </h2>
          <Field label={t("prefix")} htmlFor="qs-prefix">
            <input
              id="qs-prefix"
              name="numberPrefix"
              required
              maxLength={8}
              dir="ltr"
              defaultValue={s.numberPrefix}
              autoComplete="off"
              aria-describedby="qs-prefix-hint"
              className={`${inputClass} w-40`}
            />
          </Field>
          <p id="qs-prefix-hint" className="text-sm text-muted">
            {t("prefixHint")}
          </p>
        </Card>
        <Card aria-labelledby="qs-validity" className="flex flex-col gap-4">
          <h2 id="qs-validity" className="text-lg font-bold text-ink">
            {t("validity")}
          </h2>
          <Field label={t("validityDays")} htmlFor="qs-days">
            <input
              id="qs-days"
              name="validityDays"
              required
              inputMode="numeric"
              dir="ltr"
              maxLength={3}
              defaultValue={String(s.validityDays)}
              autoComplete="off"
              className={`${inputClass} w-32`}
            />
          </Field>
        </Card>
        <Card aria-labelledby="qs-discounts" className="flex flex-col gap-4">
          <h2 id="qs-discounts" className="text-lg font-bold text-ink">
            {t("discounts")}
          </h2>
          <p className="text-ink-soft">{t("discountsIntro")}</p>
          {percent("qs-writer", "writer", t("writer"), s.discountLimits.writer)}
          {percent("qs-approver", "approver", t("approver"), s.discountLimits.approver)}
        </Card>
        <Card aria-labelledby="qs-margins" className="flex flex-col gap-4">
          <h2 id="qs-margins" className="text-lg font-bold text-ink">
            {t("margins")}
          </h2>
          <p className="text-ink-soft">{t("marginsIntro")}</p>
          {percent("qs-margin-line", "marginLine", t("marginLine"), s.marginLimits.line)}
          {percent("qs-margin-quote", "marginQuote", t("marginQuote"), s.marginLimits.quote)}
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
