/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, formatMoney, INTL_TAG, loadMessages, type Locale } from "@designos/i18n";
import { fontFaceCss } from "./fonts.js";
import { Band, DOCUMENT_CSS, Foot, type Letterhead } from "./letterhead.js";

/**
 * Everything a change order shows (PRD M9, Phase 4 S8): what is added to a signed contract and what is taken off
 * it, what that does to the contract's value, and where both sides sign. The figures were worked out by the
 * engine; this package only lays them out and writes the fixed words in the reader's language.
 */
export interface ChangeOrderDocumentInput {
  locale: Locale;
  letterhead: Letterhead;
  /** The client: the name and the lines of the address. */
  to: { name: string; lines: string[] };
  /** "CO-1": counted per contract. */
  number: string;
  title: string;
  /** The day it was written, on the workspace's calendar (`2026-10-10`). */
  date: string;
  contract: { number: string; date: string };
  /** True once the client's agreement is recorded; else "Draft" is printed across it. */
  final: boolean;
  currency: string;
  lines: { description: string; effect: "add" | "remove"; amountMinor: number }[];
  /** What the lines do to the contract's value together; below nothing when more is taken off than added. */
  change: {
    taxableMinor: number;
    components: { name: string; rate: string; amountMinor: number }[];
    totalMinor: number;
  };
  valueBeforeMinor: number;
  valueAfterMinor: number;
  /** The contract's value after the change, in words. */
  afterInWords: string;
  /** Who agreed for the client and on which day, once that is recorded. */
  signed: { byName: string; on: string } | null;
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

const CSS = `
h1 { font-size: 13pt; margin: 8mm 0 1mm; text-align: center; letter-spacing: 0.04em; }
.subject { margin: 0 0 5mm; text-align: center; }
table.lines { width: 100%; margin-top: 2mm; }
table.lines th:first-child, table.lines td:first-child { width: 10mm; }
table.lines th.effect, table.lines td.effect { width: 40mm; white-space: nowrap; }
table.lines td.effect { color: #444444; }
table.lines th:last-child, table.lines td:last-child { width: 36mm; }
.terms { margin-top: 5mm; }
.signatures { display: flex; gap: 12mm; margin-top: 12mm; break-inside: avoid; }
.signatures .party { flex: 1; }
.signatures .who { font-weight: 700; }
.signatures .line { margin-top: 16mm; border-top: 0.3mm solid #111111; padding-top: 1mm; font-size: 8.5pt;
  color: #444444; }
.signatures .done { margin-top: 6mm; }
`;

/** The change order as one page of HTML: letterhead, parties, lines, the change in value and signature lines. */
export function ChangeOrderDocument({ input }: { input: ChangeOrderDocumentInput }) {
  const { locale, letterhead: head } = input;
  const messages = loadMessages(locale);
  const t = messages.changeOrderPdf;
  const effects = messages.changeOrders.effects as Record<string, string>;
  const taxNames = messages.quotes.taxNames as Record<string, string>;
  const money = (minor: number): string => formatMoney(minor, input.currency, locale);
  /** A change is written with its sign: what it adds starts with a plus. */
  const signed = (minor: number): string => `${minor > 0 ? "+" : ""}${money(minor)}`;
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const rows: [label: string, value: string, final?: boolean][] = [
    [t.taxable, signed(input.change.taxableMinor)],
    ...input.change.components.map((c): [string, string] => [
      `${taxNames[c.name] ?? c.name} ${c.rate}%`,
      signed(c.amountMinor),
    ]),
    [t.change, signed(input.change.totalMinor), true],
    [t.before, money(input.valueBeforeMinor)],
    [t.after, money(input.valueAfterMinor), true],
  ];

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <title>{fill(t.docTitle, { number: input.number, contract: input.contract.number })}</title>
        <style dangerouslySetInnerHTML={{ __html: `${fontFaceCss()}\n${DOCUMENT_CSS}\n${CSS}` }} />
      </head>
      <body>
        {input.final ? null : (
          <div className="draft" aria-hidden="true">
            {t.draft}
          </div>
        )}
        <main>
          <Band head={head} />

          <section className="meta">
            <div className="to">
              <div className="label">{t.client} -</div>
              <div className="who" dir="auto">
                {input.to.name}
              </div>
              {input.to.lines.map((line, i) => (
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
                {t.date}: {date(input.date)}
              </div>
              <div>
                {t.contractNo}: <span className="ltr">{input.contract.number}</span>
              </div>
              <div>
                {t.contractDate}: {date(input.contract.date)}
              </div>
            </div>
          </section>

          <h1>{t.heading}</h1>
          <p className="subject">
            <bdi>{input.title}</bdi>
          </p>

          <table className="lines">
            <thead>
              <tr>
                <th className="num">{t.no}</th>
                <th>{t.what}</th>
                <th className="effect">{t.effect}</th>
                <th className="num">{t.amount}</th>
              </tr>
            </thead>
            <tbody>
              {input.lines.map((line, i) => (
                <tr key={i}>
                  <td className="num">
                    <span className="ltr">{i + 1}</span>
                  </td>
                  <td dir="auto">{line.description}</td>
                  <td className="effect">{effects[line.effect] ?? line.effect}</td>
                  <td className="num">{money(line.amountMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="block">
            <table className="totals">
              <tbody>
                {rows.map(([label, value, final], i) => (
                  <tr key={i} className={final ? "final" : undefined}>
                    <td>{label}</td>
                    <td className="num">
                      <span className="ltr">{value}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="words">
              {t.afterInWords}: <bdi>{input.afterInWords}</bdi>
            </p>
          </div>

          <p className="terms">{fill(t.terms, { contract: input.contract.number })}</p>

          <section className="signatures">
            <div className="party">
              <div className="who" dir="auto">
                {fill(t.forCompany, { name: head.name })}
              </div>
              <div className="line">
                {head.signatoryName ? (
                  <span dir="auto">
                    {head.signatoryName}
                    {head.signatoryTitle ? ` (${head.signatoryTitle})` : ""}
                  </span>
                ) : (
                  t.signHere
                )}
              </div>
            </div>
            <div className="party">
              <div className="who" dir="auto">
                {fill(t.forClient, { name: input.to.name })}
              </div>
              {input.signed ? (
                <div className="done">
                  {fill(t.agreedBy, { name: input.signed.byName, date: date(input.signed.on) })}
                </div>
              ) : (
                <div className="line">{t.signHere}</div>
              )}
            </div>
          </section>

          <Foot head={head} />
        </main>
      </body>
    </html>
  );
}
