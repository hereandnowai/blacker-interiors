import { formatMoney, type Locale } from "@designos/i18n";
import { Badge, buttonClass, Card, PageHeader, Table, Td, Th } from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { apiFetch } from "@/lib/api";
import type { Pair, QuoteChange, QuoteComparison } from "@/lib/quotes";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("quotes"))("compare.heading") };
}

const TONE: Record<QuoteChange, "neutral" | "good" | "warn" | "bad"> = {
  same: "neutral",
  changed: "warn",
  added: "good",
  removed: "bad",
};
const HEADER_LABEL: Record<string, string> = {
  issueDate: "header.issueDate",
  validUntil: "header.validUntil",
  reference: "header.reference",
  planReference: "header.planReference",
  placeOfSupply: "header.placeOfSupply",
  rounding: "header.rounding",
  discount: "discount.onQuote",
  notes: "header.notes",
};

/**
 * Two versions of a quote side by side (PRD M8, "versioning with diff"): what changed in the heading, room by room
 * and line by line, and in the totals. Everything here comes from the API, which compares what the engine worked
 * out for each version; nothing is added up on this page.
 */
export default async function QuoteComparePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug, id } = await params;
  const query = await searchParams;
  const number = (value: string | string[] | undefined): string | null =>
    typeof value === "string" && /^[1-9]\d{0,3}$/.test(value) ? value : null;
  const from = number(query.from);
  const to = number(query.to);
  if (!from || !to) notFound();
  const base = `/t/${slug}/quotes/${id}`;
  const returnTo = `${base}/compare?from=${from}&to=${to}`;
  const t = await getTranslations("quotes");
  const tc = await getTranslations("catalog");
  const locale = (await getLocale()) as Locale;
  const c = await apiFetch<QuoteComparison>(
    `/quotes/${encodeURIComponent(id)}/compare?from=${from}&to=${to}`,
    { tenant: slug, returnTo },
  );
  const money = (minor: number | null): string =>
    minor === null ? "–" : formatMoney(minor, c.currency, locale);
  const unit = (key: string | null): string =>
    key ? (tc.has(`units.${key}`) ? tc(`units.${key}`) : key) : "";
  const versionA = t("version", { n: c.from.versionNo });
  const versionB = t("version", { n: c.to.versionNo });
  const headerValue = (field: string, value: string | null): string => {
    if (value === null) return "–";
    if (field === "rounding") return value === "unit" ? t("header.roundingUnit") : t("header.roundingNone");
    return value;
  };
  /** The value now, with what it was underneath when that differs. */
  const moved = (pair: Pair<string>, suffix = "") => (
    <>
      <span className="text-ink">
        {pair.after ?? pair.before ?? "–"}
        {(pair.after ?? pair.before) ? suffix : ""}
      </span>
      {pair.before !== null && pair.after !== null && pair.before !== pair.after ? (
        <span className="block text-sm text-muted">
          {t("compare.was", { value: `${pair.before}${suffix}` })}
        </span>
      ) : null}
    </>
  );
  const sections = c.sections.filter((s) => s.change !== "same");
  const totals: [string, Pair<number>][] = [
    [t("totals.gross"), c.totals.grossMinor],
    [t("compare.discounts"), c.totals.discountMinor],
    [t("totals.total"), c.totals.totalMinor],
    [t("compare.tax"), c.totals.taxMinor],
    [t("totals.payableRounded"), c.totals.payableMinor],
  ];
  const nothing =
    c.header.length === 0 &&
    sections.length === 0 &&
    !c.schedule &&
    !c.terms &&
    !c.materials &&
    totals.every(([, pair]) => pair.before === pair.after);

  return (
    <>
      <PageHeader
        title={`${c.number}: ${t("compare.title", { from: c.from.versionNo, to: c.to.versionNo })}`}
        description={c.title ?? t("compare.heading")}
        actions={
          <Link href={`${base}?version=${to}`} className={buttonClass("ghost")}>
            {t("compare.back")}
          </Link>
        }
      />
      <div className="flex flex-col gap-6">
        {nothing ? <p className="text-muted">{t("compare.nothing")}</p> : null}

        {c.header.length > 0 ? (
          <section aria-labelledby="compare-header">
            <h2 id="compare-header" className="mb-2 text-lg font-bold text-ink">
              {t("compare.header")}
            </h2>
            <Table caption={t("compare.header")}>
              <thead>
                <tr>
                  <Th>{t("compare.field")}</Th>
                  <Th>{versionA}</Th>
                  <Th>{versionB}</Th>
                </tr>
              </thead>
              <tbody>
                {c.header.map((row) => (
                  <tr key={row.field}>
                    <Td>{t(HEADER_LABEL[row.field] ?? "header.heading")}</Td>
                    <Td>{headerValue(row.field, row.before)}</Td>
                    <Td>{headerValue(row.field, row.after)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </section>
        ) : null}

        {sections.map((section, s) => {
          const title = section.title.after ?? section.title.before ?? "";
          const lines = section.lines.filter((l) => l.change !== "same");
          return (
            <section key={s} aria-labelledby={`compare-section-${String(s)}`}>
              <h2
                id={`compare-section-${String(s)}`}
                className="mb-2 flex flex-wrap items-center gap-2 text-lg font-bold text-ink"
              >
                {title}
                <Badge tone={TONE[section.change]}>
                  {section.change === "added"
                    ? t("compare.roomAdded")
                    : section.change === "removed"
                      ? t("compare.roomRemoved")
                      : t(`compare.changes.${section.change}`)}
                </Badge>
              </h2>
              {section.title.before !== null &&
              section.title.after !== null &&
              section.title.before !== section.title.after ? (
                <p className="mb-2 text-sm text-muted">
                  {t("compare.wasCalled", { title: section.title.before })}
                </p>
              ) : null}
              {lines.length > 0 ? (
                <Table caption={title}>
                  <thead>
                    <tr>
                      <Th>{t("compare.line")}</Th>
                      <Th>{t("compare.change")}</Th>
                      <Th>{t("lines.quantity")}</Th>
                      <Th>{t("lines.rate")}</Th>
                      <Th>{versionA}</Th>
                      <Th>{versionB}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, l) => (
                      <tr key={l}>
                        <Td>{moved(line.description)}</Td>
                        <Td>
                          <Badge tone={TONE[line.change]}>{t(`compare.changes.${line.change}`)}</Badge>
                        </Td>
                        <Td>
                          {moved(
                            line.quantity,
                            unit(line.unit.after ?? line.unit.before)
                              ? ` ${unit(line.unit.after ?? line.unit.before)}`
                              : "",
                          )}
                        </Td>
                        <Td>{moved(line.rate)}</Td>
                        <Td>{money(line.amountMinor.before)}</Td>
                        <Td>{money(line.amountMinor.after)}</Td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <Td colSpan={4}>
                        <span className="font-semibold text-ink">{t("sections.subtotal")}</span>
                      </Td>
                      <Td>{money(section.subtotalMinor.before)}</Td>
                      <Td>
                        <span className="font-semibold text-ink">{money(section.subtotalMinor.after)}</span>
                      </Td>
                    </tr>
                  </tfoot>
                </Table>
              ) : null}
            </section>
          );
        })}

        {c.schedule || c.terms || c.materials ? (
          <ul className="flex list-disc flex-col gap-1 ps-5 text-ink">
            {c.schedule ? <li>{t("compare.scheduleChanged")}</li> : null}
            {c.terms ? <li>{t("compare.termsChanged")}</li> : null}
            {c.materials ? <li>{t("compare.materialsChanged")}</li> : null}
          </ul>
        ) : null}

        <Card aria-labelledby="compare-totals" className="max-w-2xl">
          <h2 id="compare-totals" className="mb-2 text-lg font-bold text-ink">
            {t("compare.totals")}
          </h2>
          <Table caption={t("compare.totals")}>
            <thead>
              <tr>
                <Th>{t("compare.field")}</Th>
                <Th>{versionA}</Th>
                <Th>{versionB}</Th>
              </tr>
            </thead>
            <tbody>
              {totals.map(([label, pair]) => (
                <tr key={label}>
                  <Td>{label}</Td>
                  <Td>{money(pair.before)}</Td>
                  <Td>
                    <span className={pair.before === pair.after ? "text-ink" : "font-semibold text-ink"}>
                      {money(pair.after)}
                    </span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
    </>
  );
}
