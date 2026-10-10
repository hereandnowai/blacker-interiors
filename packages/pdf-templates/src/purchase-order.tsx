/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, formatMoney, INTL_TAG, loadMessages, type Locale } from "@designos/i18n";
import { fontFaceCss } from "./fonts.js";
import { Band, DOCUMENT_CSS, Foot, type Letterhead } from "./letterhead.js";

/**
 * Everything a purchase order shows (PRD M11, Phase 5 S4): who is ordering what from whom, by the pack, at what
 * price, where it goes and by when. The amounts were worked out by the engine; this package only lays them out
 * and writes the fixed words in the reader's language.
 */
export interface PurchaseOrderDocumentInput {
  locale: Locale;
  letterhead: Letterhead;
  vendor: { name: string; lines: string[]; taxNumber: string | null };
  /** Null while the order has not been placed; "Draft" is then printed across it. */
  number: string | null;
  /** The day it was placed, or the day it is printed while it is a draft (`2026-10-10`). */
  date: string;
  expectedOn: string | null;
  deliverTo: string | null;
  projectName: string | null;
  buyerTaxNumber: string | null;
  currency: string;
  lines: {
    description: string;
    vendorCode: string | null;
    /** The pack's own name, when it has one. */
    packLabel: string | null;
    /** How many of `unit` one pack holds, and how many packs. */
    packSize: string;
    unit: string;
    packs: string;
    priceMinor: number;
    amountMinor: number;
  }[];
  amounts: {
    taxableMinor: number;
    components: { name: string; rate: string; amountMinor: number }[];
    totalMinor: number;
  };
  amountInWords: string;
  notes: string | null;
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

const CSS = `
h1 { font-size: 13pt; margin: 8mm 0 5mm; text-align: center; letter-spacing: 0.04em; }
table.lines { width: 100%; margin-top: 2mm; }
table.lines th:first-child, table.lines td:first-child { width: 10mm; }
table.lines td .sub { color: #444444; font-size: 8.5pt; }
.notes { margin-top: 5mm; white-space: pre-line; }
`;

/** The purchase order as one page of HTML. */
export function PurchaseOrderDocument({ input }: { input: PurchaseOrderDocumentInput }) {
  const { locale, letterhead: head } = input;
  const messages = loadMessages(locale);
  const t = messages.purchaseOrderPdf;
  const units = messages.catalog.units as Record<string, string>;
  const taxNames = messages.quotes.taxNames as Record<string, string>;
  const money = (minor: number): string => formatMoney(minor, input.currency, locale);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const totals: [label: string, value: string, final?: boolean][] = [
    [t.taxable, money(input.amounts.taxableMinor)],
    ...input.amounts.components.map((c): [string, string] => [
      `${taxNames[c.name] ?? c.name} ${c.rate}%`,
      money(c.amountMinor),
    ]),
    [t.total, money(input.amounts.totalMinor), true],
  ];

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <title>{input.number ? fill(t.docTitle, { number: input.number }) : t.draftTitle}</title>
        <style dangerouslySetInnerHTML={{ __html: `${fontFaceCss()}\n${DOCUMENT_CSS}\n${CSS}` }} />
      </head>
      <body>
        {input.number ? null : (
          <div className="draft" aria-hidden="true">
            {t.draft}
          </div>
        )}
        <main>
          <Band head={head} />

          <section className="meta">
            <div className="to">
              <div className="label">{t.to} -</div>
              <div className="who" dir="auto">
                {input.vendor.name}
              </div>
              {input.vendor.lines.map((line, i) => (
                <div key={i} className="line" dir="auto">
                  {line}
                </div>
              ))}
              {input.vendor.taxNumber ? (
                <div className="line">
                  {t.vendorTaxNumber}: <span className="ltr">{input.vendor.taxNumber}</span>
                </div>
              ) : null}
            </div>
            <div className="facts">
              {input.number ? (
                <div>
                  {t.number}: <span className="ltr">{input.number}</span>
                </div>
              ) : null}
              <div>
                {t.date}: {date(input.date)}
              </div>
              {input.expectedOn ? (
                <div>
                  {t.expected}: {date(input.expectedOn)}
                </div>
              ) : null}
              {input.buyerTaxNumber ? (
                <div>
                  {t.ourTaxNumber}: <span className="ltr">{input.buyerTaxNumber}</span>
                </div>
              ) : null}
            </div>
          </section>

          <h1>{t.heading}</h1>

          {input.deliverTo || input.projectName ? (
            <p>
              {input.deliverTo ? (
                <>
                  {t.deliverTo}: <bdi>{input.deliverTo}</bdi>
                </>
              ) : null}
              {input.deliverTo && input.projectName ? " · " : null}
              {input.projectName ? (
                <>
                  {t.project}: <bdi>{input.projectName}</bdi>
                </>
              ) : null}
            </p>
          ) : null}

          <table className="lines">
            <thead>
              <tr>
                <th className="num">{t.no}</th>
                <th>{t.item}</th>
                <th>{t.pack}</th>
                <th className="num">{t.packs}</th>
                <th className="num">{t.price}</th>
                <th className="num">{t.amount}</th>
              </tr>
            </thead>
            <tbody>
              {input.lines.map((line, i) => (
                <tr key={i}>
                  <td className="num">
                    <span className="ltr">{i + 1}</span>
                  </td>
                  <td dir="auto">
                    {line.description}
                    {line.vendorCode ? (
                      <div className="sub">
                        <span className="ltr">{line.vendorCode}</span>
                      </div>
                    ) : null}
                  </td>
                  <td dir="auto">
                    {line.packLabel ?? (
                      <span className="ltr">
                        {line.packSize} {units[line.unit] ?? line.unit}
                      </span>
                    )}
                    {line.packLabel ? (
                      <div className="sub">
                        <span className="ltr">
                          {line.packSize} {units[line.unit] ?? line.unit}
                        </span>
                      </div>
                    ) : null}
                  </td>
                  <td className="num">
                    <span className="ltr">{line.packs}</span>
                  </td>
                  <td className="num">{money(line.priceMinor)}</td>
                  <td className="num">{money(line.amountMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="block">
            <table className="totals">
              <tbody>
                {totals.map(([label, value, final], i) => (
                  <tr key={i} className={final ? "final" : undefined}>
                    <td>{label}</td>
                    <td className="num">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="words">
              {t.amountInWords}: <bdi>{input.amountInWords}</bdi>
            </p>
          </div>

          {input.notes ? (
            <p className="notes" dir="auto">
              {input.notes}
            </p>
          ) : null}

          {head.signatoryName ? (
            <div className="regards">
              <div>{fill(t.forCompany, { name: head.name })}</div>
              <div dir="auto">{head.signatoryName}</div>
              {head.signatoryTitle ? <div dir="auto">({head.signatoryTitle})</div> : null}
            </div>
          ) : null}

          <Foot head={head} />
        </main>
      </body>
    </html>
  );
}
