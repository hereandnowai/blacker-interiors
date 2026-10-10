import { formatMoney, type Locale } from "@designos/i18n";
import { Card } from "@designos/ui";
import { getTranslations } from "next-intl/server";
import type { MoneyGlance as Figures } from "@/lib/invoices";

/**
 * A contract's, or a project's signed contracts', money at a glance (PRD M10; Phase 4 S7): what they are worth,
 * what has been invoiced and received, and what is still to come. Every figure is the API's, which has it from the
 * engine; nothing is added up here.
 */
export async function MoneyGlance({
  id,
  figures,
  locale,
  ofProject = false,
}: {
  /** The id of the heading, unique on the page. */
  id: string;
  figures: Figures;
  locale: Locale;
  /** True on a project, where the value is that of all its signed contracts. */
  ofProject?: boolean;
}) {
  const t = await getTranslations("invoices.money");
  const money = (minor: number): string => formatMoney(minor, figures.currency, locale);
  const rows: { key: string; label: string; minor: number; sub?: boolean }[] = [
    {
      key: "value",
      label: ofProject ? t("valueOfContracts", { count: figures.contracts }) : t("value"),
      minor: figures.valueMinor,
    },
    { key: "invoiced", label: t("invoiced"), minor: figures.invoicedMinor },
    { key: "toInvoice", label: t("toInvoice"), minor: figures.toInvoiceMinor },
    { key: "received", label: t("received"), minor: figures.receivedMinor },
    { key: "outstanding", label: t("outstanding"), minor: figures.outstandingMinor },
    // Only said when something is held back: otherwise all that is outstanding is due.
    ...(figures.heldMinor > 0
      ? [
          { key: "dueNow", label: t("dueNow"), minor: figures.dueNowMinor, sub: true },
          { key: "held", label: t("held"), minor: figures.heldMinor, sub: true },
        ]
      : []),
  ];
  return (
    <Card aria-labelledby={id} className="max-w-xl">
      <h2 id={id} className="mb-2 text-lg font-bold text-ink">
        {t("title")}
      </h2>
      <dl className="flex flex-col">
        {rows.map((row) => (
          <div
            key={row.key}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-line py-2 first:border-t-0"
          >
            <dt className={row.sub ? "ps-4 text-sm text-muted" : "text-ink-soft"}>{row.label}</dt>
            <dd className={row.sub ? "text-sm text-ink" : "font-semibold text-ink"}>{money(row.minor)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
