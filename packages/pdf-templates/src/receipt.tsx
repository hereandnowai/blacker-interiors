/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, formatMoney, INTL_TAG, loadMessages, type Locale } from "@designos/i18n";
import { fontFaceCss } from "./fonts.js";
import { Band, DOCUMENT_CSS, Foot, type Letterhead } from "./letterhead.js";

/**
 * Everything a receipt shows (PRD M10, Phase 4 S6): that an amount arrived from a client for an invoice, how and
 * on which day. Nothing is worked out here; the fixed words are written in the reader's language.
 */
export interface ReceiptDocumentInput {
  locale: Locale;
  letterhead: Letterhead;
  number: string;
  /** The day the money arrived (`2026-10-10`). */
  paidOn: string;
  currency: string;
  amountMinor: number;
  amountInWords: string;
  /** How it came: a key such as `upi` or `bank_transfer`. */
  method: string;
  reference: string | null;
  from: { name: string; lines: string[] };
  seller: { taxNumber: string | null };
  invoice: { number: string; date: string };
  notes: string | null;
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

const CSS = `
h1 { font-size: 13pt; margin: 8mm 0 5mm; text-align: center; letter-spacing: 0.04em; }
.sum { margin-top: 6mm; font-size: 11pt; }
.sum .amount { font-weight: 700; }
table.facts { margin-top: 5mm; width: 70%; }
table.facts td { border: none; padding: 0.8mm 3mm 0.8mm 0; }
table.facts td.label { color: #444444; white-space: nowrap; width: 32%; }
`;

/** The receipt as one page of HTML. */
export function ReceiptDocument({ input }: { input: ReceiptDocumentInput }) {
  const { locale, letterhead: head } = input;
  const messages = loadMessages(locale);
  const t = messages.receiptPdf;
  const methods = messages.payments.methods as Record<string, string>;
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const rows: [string, string, boolean?][] = [
    [t.method, methods[input.method] ?? input.method],
    ...(input.reference ? ([[t.reference, input.reference, true]] as [string, string, boolean][]) : []),
    [t.invoice, `${input.invoice.number} (${date(input.invoice.date)})`, true],
    ...(input.seller.taxNumber
      ? ([[t.ourTaxNumber, input.seller.taxNumber, true]] as [string, string, boolean][])
      : []),
    ...(input.notes ? ([[t.notes, input.notes]] as [string, string][]) : []),
  ];

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <title>{fill(t.docTitle, { number: input.number })}</title>
        <style dangerouslySetInnerHTML={{ __html: `${fontFaceCss()}\n${DOCUMENT_CSS}\n${CSS}` }} />
      </head>
      <body>
        <main>
          <Band head={head} />

          <section className="meta">
            <div className="to">
              <div className="label">{t.from} -</div>
              <div className="who" dir="auto">
                {input.from.name}
              </div>
              {input.from.lines.map((line, i) => (
                <div key={i} className="line" dir="auto">
                  {line}
                </div>
              ))}
            </div>
            <div className="facts">
              <div>
                {t.number}: <span className="ltr">{input.number}</span>
              </div>
              <div>
                {t.date}: {date(input.paidOn)}
              </div>
            </div>
          </section>

          <h1>{t.heading}</h1>

          <p className="sum">
            {t.received}{" "}
            <span className="amount">{formatMoney(input.amountMinor, input.currency, locale)}</span>
          </p>
          <p className="words">
            {t.amountInWords}: <bdi>{input.amountInWords}</bdi>
          </p>

          <table className="facts">
            <tbody>
              {rows.map(([label, value, isolate], i) => (
                <tr key={i}>
                  <td className="label">{label}</td>
                  <td dir="auto">{isolate ? <span className="ltr">{value}</span> : value}</td>
                </tr>
              ))}
            </tbody>
          </table>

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
