import { formatMoney, INTL_TAG, type Locale } from "@designos/i18n";
import { Card, Table, Td, Th } from "@designos/ui";
import { getLocale, getTranslations } from "next-intl/server";
import { measurementsText, warningPlace, warningText } from "@/lib/quote-text";
import type { Quote } from "@/lib/quotes";

/**
 * A quote as a document: its rooms and lines, the totals, the tax, the payment schedule, the materials and the
 * terms, with the things to check listed first. Every figure comes from the API, which gets it from the engine;
 * nothing is added up here.
 */
export async function QuoteDocument({ quote }: { quote: Quote }) {
  const t = await getTranslations("quotes");
  const tc = await getTranslations("catalog");
  const locale = (await getLocale()) as Locale;
  const v = quote.version;
  const money = (minor: number): string => formatMoney(minor, v.currency, locale);
  const unit = (key: string | null): string =>
    key ? (tc.has(`units.${key}`) ? tc(`units.${key}`) : key) : "";
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeZone: "UTC" });
  const date = (iso: string | null): string => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : "");
  const hasDiscount = v.totals.discountMinor > 0;
  const taxOnTop = v.tax !== null && !v.tax.pricesIncludeTax;

  return (
    <div className="flex flex-col gap-6">
      {v.warnings.length > 0 ? (
        <Card aria-labelledby="quote-warnings" className="border-warn">
          <h2 id="quote-warnings" className="mb-2 text-lg font-bold text-ink">
            {t("warnings.title")}
          </h2>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-ink">
            {v.warnings.map((w, i) => {
              const place = warningPlace(t, w, v.sections);
              return (
                <li key={i}>
                  {place ? <span className="font-semibold">{place}: </span> : null}
                  {warningText(t, w)}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
        {[
          [t("header.issueDate"), date(v.issueDate)],
          [t("header.validUntil"), date(v.validUntil)],
          [t("header.reference"), v.reference ?? ""],
          [t("header.planReference"), v.planReference ?? ""],
        ]
          .filter(([, value]) => value !== "")
          .map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm font-semibold text-muted">{label}</dt>
              <dd className="text-ink">{value}</dd>
            </div>
          ))}
      </dl>

      {v.sections.map((section, s) => (
        <section key={section.id} aria-labelledby={`quote-section-${String(s)}`}>
          <h2 id={`quote-section-${String(s)}`} className="mb-2 text-lg font-bold text-ink">
            {section.serial !== null ? `${String(section.serial)}. ` : ""}
            {section.title}
          </h2>
          {section.lines.length === 0 ? (
            <p className="text-muted">{t("sections.empty")}</p>
          ) : (
            <Table caption={section.title}>
              <thead>
                <tr>
                  <Th>{t("lines.serial")}</Th>
                  <Th>{t("lines.description")}</Th>
                  <Th>{t("lines.measurements")}</Th>
                  <Th>{t("lines.quantity")}</Th>
                  <Th>{t("lines.unit")}</Th>
                  <Th>{t("lines.rate")}</Th>
                  <Th>{t("lines.amount")}</Th>
                </tr>
              </thead>
              <tbody>
                {section.lines.map((line, l) => {
                  const mine = v.warnings.filter((w) => w.at?.section === s && w.at.line === l);
                  return (
                    <tr key={line.id}>
                      <Td>{line.serial ?? ""}</Td>
                      <Td>
                        <span className="text-ink">{line.description}</span>
                        {mine.map((w, i) => (
                          <span key={i} className="mt-1 block text-sm font-semibold text-warn">
                            {warningText(t, w)}
                          </span>
                        ))}
                      </Td>
                      <Td>
                        <span dir="ltr">{measurementsText(line)}</span>
                      </Td>
                      <Td>{line.quantity ?? ""}</Td>
                      <Td>{unit(line.unit)}</Td>
                      <Td>{line.rate !== null && line.kind !== "lump_sum" ? line.rate : ""}</Td>
                      <Td>{money(line.amountMinor)}</Td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                {section.discountMinor > 0 ? (
                  <tr>
                    <Td colSpan={6}>{t("discount.onSection")}</Td>
                    <Td>{money(-section.discountMinor)}</Td>
                  </tr>
                ) : null}
                <tr>
                  <Td colSpan={6}>
                    <span className="font-semibold text-ink">{t("sections.subtotal")}</span>
                  </Td>
                  <Td>
                    <span className="font-semibold text-ink">{money(section.subtotalMinor)}</span>
                  </Td>
                </tr>
              </tfoot>
            </Table>
          )}
        </section>
      ))}

      <Card aria-labelledby="quote-totals" className="max-w-xl">
        <h2 id="quote-totals" className="mb-3 text-lg font-bold text-ink">
          {t("totals.title")}
        </h2>
        <dl className="flex flex-col gap-1.5">
          {(
            [
              hasDiscount ? [t("totals.gross"), money(v.totals.grossMinor)] : null,
              hasDiscount
                ? [
                    t("totals.discount", { percent: v.totals.discountPercent }),
                    money(-v.totals.discountMinor),
                  ]
                : null,
              [taxOnTop ? t("totals.totalBeforeTax") : t("totals.total"), money(v.totals.totalMinor)],
              ...(taxOnTop
                ? (v.tax?.groups ?? []).flatMap((g) =>
                    g.components.map((c) => [
                      `${t.has(`taxNames.${c.name}`) ? t(`taxNames.${c.name}`) : c.name} ${c.rate}%`,
                      money(c.amountMinor),
                    ]),
                  )
                : []),
              taxOnTop ? [t("totals.payable"), money(v.totals.payableMinor)] : null,
              v.totals.payableRoundingDifferenceMinor !== 0
                ? [t("totals.rounding"), money(v.totals.payableRoundingDifferenceMinor)]
                : null,
            ] as ([string, string] | null)[]
          )
            .filter((row): row is [string, string] => row !== null)
            .map(([label, value], i) => (
              <div key={i} className="flex justify-between gap-6">
                <dt className="text-ink-soft">{label}</dt>
                <dd className="text-ink">{value}</dd>
              </div>
            ))}
          <div className="mt-1 flex justify-between gap-6 border-t border-line pt-2">
            <dt className="font-bold text-ink">{t("totals.payableRounded")}</dt>
            <dd className="font-bold text-ink">{money(v.totals.payableRoundedMinor)}</dd>
          </div>
        </dl>
        <p className="mt-3 text-sm text-muted">{t("totals.words")}</p>
        <p className="text-ink">{quote.amountInWords}</p>
        {v.tax?.pricesIncludeTax ? <p className="mt-2 text-sm text-muted">{t("totals.inclusive")}</p> : null}
        {v.tax?.beta ? <p className="mt-2 text-sm font-semibold text-warn">{t("totals.beta")}</p> : null}
      </Card>

      {v.schedule.length > 0 ? (
        <section aria-labelledby="quote-schedule" className="max-w-xl">
          <h2 id="quote-schedule" className="mb-2 text-lg font-bold text-ink">
            {t("schedule.title")}
          </h2>
          <Table caption={t("schedule.title")}>
            <thead>
              <tr>
                <Th>{t("schedule.label")}</Th>
                <Th>{t("schedule.percent")}</Th>
                <Th>{t("schedule.amount")}</Th>
              </tr>
            </thead>
            <tbody>
              {v.schedule.map((m, i) => (
                <tr key={i}>
                  <Td>{m.label}</Td>
                  <Td>{m.percent}%</Td>
                  <Td>{money(m.amountMinor)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      ) : null}

      {v.materials.length > 0 ? (
        <section aria-labelledby="quote-materials" className="max-w-3xl">
          <h2 id="quote-materials" className="mb-2 text-lg font-bold text-ink">
            {t("materials.title")}
          </h2>
          <Table caption={t("materials.title")}>
            <thead>
              <tr>
                <Th>{t("materials.label")}</Th>
                <Th>{t("materials.value")}</Th>
              </tr>
            </thead>
            <tbody>
              {v.materials.map((m, i) => (
                <tr key={i}>
                  <Td>{m.label}</Td>
                  <Td>{m.value}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      ) : null}

      {v.terms.length > 0 ? (
        <section aria-labelledby="quote-terms" className="max-w-3xl">
          <h2 id="quote-terms" className="mb-2 text-lg font-bold text-ink">
            {t("terms.title")}
          </h2>
          {v.terms.map((group, i) => (
            <div key={i} className="mb-3">
              <h3 className="font-semibold text-ink">{group.heading}</h3>
              <ul className="list-disc ps-5 text-ink-soft">
                {group.items.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}

      {v.notes ? <p className="max-w-3xl whitespace-pre-line text-ink-soft">{v.notes}</p> : null}
    </div>
  );
}
