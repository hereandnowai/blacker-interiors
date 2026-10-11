import { buttonClass, Card, Field, focusRing, inputClass, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { apiFetch, getMe } from "@/lib/api";
import { env } from "@/lib/env";
import { savePlanPage } from "@/lib/plan-page-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("planPage"))("title") };
}

type Tier = "essential" | "standard" | "premium";
interface View {
  settings: {
    enabled: boolean;
    belowPercent: string;
    abovePercent: string;
    roundTo: string;
    rates: Record<Tier, Record<string, string>>;
  };
  currency: string;
  areaUnit: "sqft" | "sqm";
  roomTypes: string[];
  tiers: Tier[];
}

const ERRORS = ["number", "percent", "rates", "generic"] as const;

/**
 * What a workspace sets about its public plan page (Phase 3 S14): whether it exists, how wide the price range is
 * shown, and what a unit of floor of each kind of room usually comes to with this firm at each budget. The rates
 * are the firm's own figures; the page stays off until they are typed in. Only someone who looks after the
 * workspace's settings changes them.
 */
export default async function PlanPageSettings({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { slug } = await params;
  const { saved } = await searchParams;
  const returnTo = `/t/${slug}/settings/plan-page`;
  const t = await getTranslations("planPage");
  const tp = await getTranslations("pipeline");
  const tr = await getTranslations("plans.roomTypes");
  const tt = await getTranslations("designs.tiers");
  const me = await getMe(slug, returnTo);
  if (!me.permissions.includes("tenant.settings.update")) forbidden();
  const v = await apiFetch<View>("/intake-settings", { tenant: slug, returnTo });
  const s = v.settings;
  const messages: Record<string, string> = {};
  for (const key of ERRORS) messages[key] = t(`errors.${key}`);
  const unit = t(`units.${v.areaUnit}`);
  const address = new URL(`/start/${slug}`, env().PUBLIC_URL).toString();
  const amount = (id: string, name: string, label: string, value: string, hint?: string) => (
    <div className="flex flex-col gap-1">
      <Field label={label} htmlFor={id}>
        <input
          id={id}
          name={name}
          required
          inputMode="decimal"
          dir="ltr"
          maxLength={12}
          defaultValue={value}
          autoComplete="off"
          aria-describedby={hint ? `${id}-hint` : undefined}
          className={`${inputClass} w-40`}
        />
      </Field>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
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
        action={savePlanPage}
        messages={messages}
        className="flex flex-col gap-6"
      >
        <input type="hidden" name="slug" value={slug} />
        <Card aria-labelledby="pp-state" className="flex max-w-3xl flex-col gap-3">
          <h2 id="pp-state" className="text-lg font-bold text-ink">
            {t("state")}
          </h2>
          <label className="flex min-h-11 items-start gap-3">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={s.enabled}
              aria-describedby="pp-enabled-hint"
              className="mt-1 size-5"
            />
            <span className="font-semibold text-ink">{t("enabled")}</span>
          </label>
          <p id="pp-enabled-hint" className="text-sm text-muted">
            {t("enabledHint")}
          </p>
          {s.enabled ? (
            <p className="text-ink-soft">
              {t("link")}{" "}
              <a
                href={address}
                dir="ltr"
                className={`font-semibold text-ink underline underline-offset-4 ${focusRing}`}
              >
                {address}
              </a>
            </p>
          ) : (
            <p className="text-ink-soft">{t("off")}</p>
          )}
        </Card>
        <Card aria-labelledby="pp-range" className="flex max-w-3xl flex-col gap-4">
          <h2 id="pp-range" className="text-lg font-bold text-ink">
            {t("range")}
          </h2>
          <p className="text-ink-soft">{t("rangeIntro")}</p>
          {amount("pp-below", "belowPercent", t("below"), s.belowPercent)}
          {amount("pp-above", "abovePercent", t("above"), s.abovePercent)}
          {amount("pp-round", "roundTo", t("roundTo", { currency: v.currency }), s.roundTo, t("roundHint"))}
        </Card>
        <section aria-labelledby="pp-rates" className="flex flex-col gap-3">
          <h2 id="pp-rates" className="text-lg font-bold text-ink">
            {t("rates")}
          </h2>
          <p className="max-w-3xl text-ink-soft">{t("ratesIntro", { unit, currency: v.currency })}</p>
          <Table caption={t("ratesTable", { unit, currency: v.currency })}>
            <thead>
              <tr>
                <Th>{t("roomKind")}</Th>
                {v.tiers.map((tier) => (
                  <Th key={tier}>{tt(tier)}</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {v.roomTypes.map((type) => (
                <tr key={type}>
                  <Th scope="row">{tr.has(type) ? tr(type) : type}</Th>
                  {v.tiers.map((tier) => (
                    <Td key={tier}>
                      <input
                        name={`rate.${tier}.${type}`}
                        // Two words that are already in the reader's language, put side by side.
                        aria-label={`${tr.has(type) ? tr(type) : type}, ${tt(tier)}`}
                        inputMode="decimal"
                        dir="ltr"
                        maxLength={12}
                        defaultValue={s.rates[tier][type] ?? ""}
                        autoComplete="off"
                        className={`${inputClass} w-32`}
                      />
                    </Td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
        <div>
          <button type="submit" className={buttonClass("primary")}>
            {t("save")}
          </button>
        </div>
      </ActionForm>
    </>
  );
}
