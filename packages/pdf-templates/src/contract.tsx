/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, formatMoney, INTL_TAG, loadMessages, type Locale } from "@designos/i18n";
import { fontFaceCss } from "./fonts.js";
import { Band, DOCUMENT_CSS, Foot, type Letterhead } from "./letterhead.js";

/**
 * Everything a contract document shows (PRD M9, Phase 4 S3). The wording arrives with its merge fields filled in;
 * the value was worked out by the engine when the quote was accepted. This package only lays them out and writes
 * the fixed words in the reader's language.
 */
export interface ContractDocumentInput {
  locale: Locale;
  letterhead: Letterhead;
  /** The client: the name and the lines of the address. */
  to: { name: string; lines: string[] };
  number: string;
  title: string | null;
  /** The day the contract was prepared, on the workspace's calendar (`2026-10-10`). */
  date: string;
  quoteNumber: string;
  /** True once the contract has gone out (sent or signed); else "Draft" is printed across it. */
  final: boolean;
  currency: string;
  sections: { heading: string; clauses: string[] }[];
  value: {
    taxableMinor: number;
    components: { name: string; rate: string; amountMinor: number }[];
    roundingMinor: number;
    totalMinor: number;
  };
  amountInWords: string;
  schedule: { label: string; percent: string; amountMinor: number }[];
  /** Percent held back from each invoice until handover; null when nothing is held back. */
  retentionPercent: string | null;
  /** Who signed for the client and on which day, once that is recorded. */
  signed: { byName: string; on: string } | null;
  /**
   * The change orders agreed since signing, and what the contract is worth with them. The value above is the one
   * that was signed. Left out when there are none.
   */
  changes?: {
    orders: { number: string; title: string; on: string; totalMinor: number }[];
    valueNowMinor: number;
  };
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

const CSS = `
h1 { font-size: 13pt; margin: 8mm 0 1mm; text-align: center; letter-spacing: 0.04em; }
.subject { margin: 0 0 5mm; text-align: center; }
.wording h2 { break-after: avoid; }
.wording p { margin: 0 0 1.5mm; display: flex; gap: 2mm; }
.wording p .no { flex: none; min-width: 8mm; color: #444444; }
.wording p .text { white-space: pre-line; }
.signatures { display: flex; gap: 12mm; margin-top: 12mm; break-inside: avoid; }
.signatures .party { flex: 1; }
.signatures .who { font-weight: 700; }
.signatures .line { margin-top: 16mm; border-top: 0.3mm solid #111111; padding-top: 1mm; font-size: 8.5pt;
  color: #444444; }
.signatures .done { margin-top: 6mm; }
`;

/** The contract as one page of HTML: letterhead, parties, wording, value, payment schedule and signature lines. */
export function ContractDocument({ input }: { input: ContractDocumentInput }) {
  const { locale, letterhead: head } = input;
  const messages = loadMessages(locale);
  const t = messages.contractPdf;
  const taxNames = messages.quotes.taxNames as Record<string, string>;
  const money = (minor: number): string => formatMoney(minor, input.currency, locale);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const valueRows: [label: string, value: string, final?: boolean][] = [
    [t.taxable, money(input.value.taxableMinor)],
    ...input.value.components.map((c): [string, string] => [
      `${taxNames[c.name] ?? c.name} ${c.rate}%`,
      money(c.amountMinor),
    ]),
    ...(input.value.roundingMinor !== 0
      ? ([[t.rounding, money(input.value.roundingMinor)]] as [string, string][])
      : []),
    [t.total, money(input.value.totalMinor), true],
  ];

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <title>{fill(t.docTitle, { number: input.number })}</title>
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
                {t.contractNo}: <span className="ltr">{input.number}</span>
              </div>
              <div>
                {t.date}: {date(input.date)}
              </div>
              <div>
                {t.quoteNo}: <span className="ltr">{input.quoteNumber}</span>
              </div>
            </div>
          </section>

          <h1>{t.heading}</h1>
          {input.title ? (
            <p className="subject">
              <bdi>{input.title}</bdi>
            </p>
          ) : null}

          {input.sections.length > 0 ? (
            <div className="wording">
              {input.sections.map((section, s) => (
                <div key={s}>
                  <h2>
                    {s + 1}. <bdi>{section.heading}</bdi>
                  </h2>
                  {section.clauses.map((clause, c) => (
                    <p key={c}>
                      <span className="no ltr">
                        {s + 1}.{c + 1}
                      </span>
                      <span className="text" dir="auto">
                        {clause}
                      </span>
                    </p>
                  ))}
                </div>
              ))}
            </div>
          ) : null}

          <div className="block">
            <h2>{t.value}</h2>
            <table className="totals">
              <tbody>
                {valueRows.map(([label, value, final], i) => (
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

          {input.schedule.length > 0 ? (
            <div className="block">
              <h2>{t.schedule}</h2>
              <table className="schedule">
                <thead>
                  <tr>
                    <th>{t.milestone}</th>
                    <th className="num">{t.percent}</th>
                    <th className="num">{t.amount}</th>
                  </tr>
                </thead>
                <tbody>
                  {input.schedule.map((m, i) => (
                    <tr key={i}>
                      <td dir="auto">{m.label}</td>
                      <td className="num">
                        <span className="ltr">{m.percent}%</span>
                      </td>
                      <td className="num">{money(m.amountMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {input.retentionPercent ? (
            <p className="block">{fill(t.retention, { percent: input.retentionPercent })}</p>
          ) : null}
          {input.changes && input.changes.orders.length > 0 ? (
            <div className="block">
              <h2>{t.changesTitle}</h2>
              <table className="schedule">
                <thead>
                  <tr>
                    <th>{t.changeNo}</th>
                    <th>{t.changeOn}</th>
                    <th className="num">{t.changeAmount}</th>
                  </tr>
                </thead>
                <tbody>
                  {input.changes.orders.map((order, i) => (
                    <tr key={i}>
                      <td dir="auto">
                        <span className="ltr">{order.number}</span>: <bdi>{order.title}</bdi>
                      </td>
                      <td>{date(order.on)}</td>
                      <td className="num">
                        <span className="ltr">
                          {order.totalMinor > 0 ? "+" : ""}
                          {money(order.totalMinor)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="totals">
                <tbody>
                  <tr className="final">
                    <td>{t.valueNow}</td>
                    <td className="num">{money(input.changes.valueNowMinor)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : null}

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
                  {fill(t.signedBy, { name: input.signed.byName, date: date(input.signed.on) })}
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
