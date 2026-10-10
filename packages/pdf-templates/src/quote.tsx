/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it: the worker starts under `tsx`, which
// takes its settings from the directory it is started in, not from this package.
import { directionOf, formatMoney, INTL_TAG, loadMessages, type Locale } from "@designos/i18n";
import type { ReactNode } from "react";
import { safeColour, textOn } from "./colour.js";
import { FONT_STACK, fontFaceCss } from "./fonts.js";

/** What a workspace prints at the top and the bottom of its documents. */
export interface Letterhead {
  /** The workspace's name, set in type when there is no logo. */
  name: string;
  /** The logo as a `data:` URI of a PNG, JPEG or WebP image; null when the workspace has none. */
  logo: string | null;
  /** `#rrggbb` backgrounds of the band at the top and the band at the bottom; anything else falls back. */
  bandColour: string | null;
  footerColour: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
}

export interface QuoteDocumentLine {
  serial: number | null;
  description: string;
  kind: string;
  width: string | null;
  height: string | null;
  depth: string | null;
  /** The quantity the amount was worked out from, and the unit it is counted in (a key such as `sqft`). */
  quantity: string | null;
  unit: string | null;
  /** Major units of the quote's currency; null for a lump sum. */
  rate: string | null;
  amountMinor: number;
}

export interface QuoteDocumentSection {
  serial: number | null;
  title: string;
  discountMinor: number;
  subtotalMinor: number;
  lines: QuoteDocumentLine[];
}

/**
 * Everything the quote document shows. The figures were worked out by the engine before they got here: this
 * package only lays them out and writes them in the reader's language.
 */
export interface QuoteDocumentInput {
  locale: Locale;
  letterhead: Letterhead;
  /** Who the quote is for: the client's name and the lines of the address. */
  to: { name: string; lines: string[] };
  number: string;
  title: string | null;
  versionNo: number;
  /** True for a version that has gone out (issued, accepted, declined, expired or replaced); else "Draft" is printed across it. */
  final: boolean;
  currency: string;
  issueDate: string | null;
  validUntil: string | null;
  reference: string | null;
  notes: string | null;
  sections: QuoteDocumentSection[];
  totals: {
    grossMinor: number;
    discountMinor: number;
    totalMinor: number;
    /** The total as it is quoted before tax: rounded when the workspace rounds. */
    roundedMinor: number;
    payableMinor: number;
    payableRoundedMinor: number;
    payableRoundingDifferenceMinor: number;
  };
  tax: {
    pricesIncludeTax: boolean;
    groups: { components: { name: string; rate: string; amountMinor: number }[] }[];
  } | null;
  amountInWords: string;
  schedule: { label: string; percent: string; amountMinor: number }[];
  materials: { label: string; value: string }[];
  terms: { heading: string; items: string[] }[];
}

/** A rate as the reference prints it: "950", not "950.00"; decimals that say something stay. */
const plainRate = (rate: string | null): string | null => (rate === null ? null : rate.replace(/\.0+$/, ""));

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

const CSS = `
@page { size: A4; margin: 14mm 12mm 16mm 12mm; }
* { box-sizing: border-box; }
html { font-family: ${FONT_STACK}; font-size: 9.5pt; line-height: 1.4; color: #111111; }
body { margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.band { display: flex; align-items: center; justify-content: flex-end; min-height: 30mm; padding: 6mm 8mm; }
.band img { max-height: 22mm; max-width: 70mm; }
.band .name { font-size: 20pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.meta { display: flex; justify-content: space-between; gap: 10mm; margin-top: 10mm; }
.meta .to .label { margin-bottom: 2mm; }
.meta .to .who { font-weight: 700; padding-inline-start: 5mm; }
.meta .to .line { padding-inline-start: 5mm; }
.meta .facts { text-align: end; }
.subject { margin: 7mm 0 5mm; font-weight: 700; }
table { width: calc(100% - 0.4mm); margin-inline: 0.2mm; border-collapse: collapse; }
table.lines { table-layout: fixed; font-size: 9pt; }
table.lines th, table.lines td { padding: 1mm 1.2mm; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
tr.section { break-after: avoid; }
tr.grand { break-before: avoid; }
th, td { border: 0.3mm solid #8a8a8a; padding: 1mm 1.5mm; vertical-align: top; text-align: start;
  overflow-wrap: anywhere; }
th { background: #f1dfa6; font-weight: 700; }
td.num, th.num { text-align: end; }
td.num { white-space: nowrap; }
tr.section td { background: #f7edc8; font-weight: 700; }
tr.grand td { background: #f1dfa6; font-weight: 700; }
td.strong { font-weight: 700; }
.ltr { direction: ltr; unicode-bidi: isolate; }
[dir="auto"] { unicode-bidi: plaintext; }
.block { margin-top: 7mm; break-inside: avoid; }
.totals { margin-inline-start: auto; width: 60%; }
.totals td { border: none; padding: 0.8mm 1.5mm; }
.totals tr.final td { border-top: 0.3mm solid #111111; font-weight: 700; }
.words { margin-top: 6mm; font-weight: 700; }
h2 { font-size: 10pt; margin: 7mm 0 2mm; }
h3 { font-size: 9.5pt; margin: 3mm 0 0; }
.materials td { border: none; padding: 0.5mm 1.5mm 0.5mm 0; }
.materials td.label { font-weight: 700; width: 38%; }
.terms p { margin: 0; }
.schedule { width: 70%; }
.regards { margin-top: 9mm; break-inside: avoid; }
.foot { margin-top: 10mm; padding: 4mm 8mm; text-align: center; break-inside: avoid; }
.foot .contacts span + span::before { content: "  ·  "; }
.draft { position: fixed; top: 42%; left: 0; right: 0; text-align: center; font-size: 90pt; font-weight: 700;
  color: rgba(0,0,0,0.07); transform: rotate(-28deg); z-index: 0; pointer-events: none; }
main { position: relative; z-index: 1; }
`;

/** The quote as one page of HTML, laid out like Blacker's reference estimate (`reference/`). */
export function QuoteDocument({ input }: { input: QuoteDocumentInput }) {
  const { locale, letterhead: head } = input;
  const messages = loadMessages(locale);
  const t = messages.quotePdf;
  const units = messages.catalog.units as Record<string, string>;
  const taxNames = messages.quotes.taxNames as Record<string, string>;
  const money = (minor: number): string => formatMoney(minor, input.currency, locale);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" });
  const date = (iso: string | null): string | null => (iso ? day.format(new Date(`${iso}T00:00:00Z`)) : null);
  const band = safeColour(head.bandColour, "#efe3d5");
  const foot = safeColour(head.footerColour, "#7a4a2e");
  const taxOnTop = input.tax !== null && !input.tax.pricesIncludeTax;
  const hasDiscount = input.totals.discountMinor > 0;
  const contacts = [head.phone, head.email, head.website].filter((value): value is string => !!value);
  const ltr = (text: string | null): ReactNode =>
    text === null ? null : <span className="ltr">{text}</span>;

  const totalRows: [label: string, value: string, final?: boolean][] = [
    ...(hasDiscount
      ? ([
          [t.gross, money(input.totals.grossMinor)],
          [t.discount, money(-input.totals.discountMinor)],
        ] as [string, string][])
      : []),
    [taxOnTop ? t.totalBeforeTax : t.total, money(input.totals.totalMinor)],
    ...(taxOnTop
      ? (input.tax?.groups ?? []).flatMap((group) =>
          group.components.map((c): [string, string] => [
            `${taxNames[c.name] ?? c.name} ${c.rate}%`,
            money(c.amountMinor),
          ]),
        )
      : []),
    ...(taxOnTop ? ([[t.payable, money(input.totals.payableMinor)]] as [string, string][]) : []),
    ...(input.totals.payableRoundingDifferenceMinor !== 0
      ? ([[t.rounding, money(input.totals.payableRoundingDifferenceMinor)]] as [string, string][])
      : []),
    [t.payableRounded, money(input.totals.payableRoundedMinor), true],
  ];

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <title>{fill(t.docTitle, { number: input.number })}</title>
        <style dangerouslySetInnerHTML={{ __html: `${fontFaceCss()}\n${CSS}` }} />
      </head>
      <body>
        {input.final ? null : (
          <div className="draft" aria-hidden="true">
            {t.draft}
          </div>
        )}
        <main>
          <header className="band" style={{ background: band, color: textOn(band) }}>
            {head.logo ? <img src={head.logo} alt={head.name} /> : <span className="name">{head.name}</span>}
          </header>

          <section className="meta">
            <div className="to">
              <div className="label">{t.to} -</div>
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
              {date(input.issueDate) ? (
                <div>
                  {t.date}: {date(input.issueDate)}
                </div>
              ) : null}
              <div>
                {t.quoteNo}: {ltr(input.number)}
                {input.versionNo > 1 ? ` (${fill(t.version, { n: input.versionNo })})` : ""}
              </div>
              {date(input.validUntil) ? (
                <div>
                  {t.validUntil}: {date(input.validUntil)}
                </div>
              ) : null}
            </div>
          </section>

          {input.title ? (
            <p className="subject">
              {t.subject} – <bdi>{input.title}</bdi>
            </p>
          ) : null}

          <table className="lines">
            <colgroup>
              {[6, 27, 5, 5, 5, 8, 7, 9, 14, 14].map((width, i) => (
                <col key={i} style={{ width: `${String(width)}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th colSpan={2}>{ltr(input.reference)}</th>
                <th colSpan={8} />
              </tr>
              <tr>
                <th>{t.serial}</th>
                <th>{t.description}</th>
                <th colSpan={3}>{t.measurements}</th>
                <th>{t.area}</th>
                <th>{t.unit}</th>
                <th className="num">{t.rate}</th>
                <th className="num">{t.amount}</th>
                <th className="num">{t.sectionTotal}</th>
              </tr>
              <tr>
                <th />
                <th />
                <th>{t.width}</th>
                <th>{t.height}</th>
                <th>{t.depth}</th>
                <th colSpan={5} />
              </tr>
            </thead>
            <tbody>
              {input.sections.map((section, s) => (
                <SectionRows
                  key={s}
                  section={section}
                  money={money}
                  units={units}
                  label={t.sectionDiscount}
                />
              ))}
              <tr className="grand">
                <td colSpan={8} />
                <td className="num">{money(input.totals.totalMinor)}</td>
                <td className="num">{money(input.totals.roundedMinor)}</td>
              </tr>
            </tbody>
          </table>

          <div className="block">
            <table className="totals">
              <tbody>
                {totalRows.map(([label, value, final], i) => (
                  <tr key={i} className={final ? "final" : undefined}>
                    <td>{label}</td>
                    <td className="num">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {input.tax?.pricesIncludeTax ? <p>{t.inclusive}</p> : null}
            <p className="words">
              {t.amountInWords} – <bdi>{input.amountInWords}</bdi>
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
                    <th className="num">{t.scheduleAmount}</th>
                  </tr>
                </thead>
                <tbody>
                  {input.schedule.map((milestone, i) => (
                    <tr key={i}>
                      <td dir="auto">{milestone.label}</td>
                      <td className="num">{ltr(`${milestone.percent}%`)}</td>
                      <td className="num">{money(milestone.amountMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {input.materials.length > 0 ? (
            <div className="block">
              <h2>{t.materials}</h2>
              <table className="materials">
                <tbody>
                  {input.materials.map((row, i) => (
                    <tr key={i}>
                      <td className="label" dir="auto">
                        {row.label}
                      </td>
                      <td dir="auto">{row.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {input.terms.length > 0 ? (
            <div className="terms">
              <h2>{t.terms}</h2>
              {input.terms.map((group, i) => (
                <div key={i}>
                  <h3 dir="auto">{group.heading}</h3>
                  {group.items.map((item, j) => (
                    <p key={j} dir="auto">
                      * {item}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          ) : null}

          {input.notes ? (
            <div className="block">
              <h2>{t.notes}</h2>
              {input.notes.split("\n").map((line, i) => (
                <p key={i} dir="auto">
                  {line}
                </p>
              ))}
            </div>
          ) : null}

          {head.signatoryName ? (
            <div className="regards">
              <div>{t.regards}</div>
              <div dir="auto">{head.signatoryName}</div>
              {head.signatoryTitle ? <div dir="auto">({head.signatoryTitle})</div> : null}
            </div>
          ) : null}

          {head.address || contacts.length > 0 ? (
            <footer className="foot" style={{ background: foot, color: textOn(foot) }}>
              {head.address ? <div dir="auto">{head.address}</div> : null}
              {contacts.length > 0 ? (
                <div className="contacts">
                  {contacts.map((contact, i) => (
                    <span key={i} className="ltr">
                      {contact}
                    </span>
                  ))}
                </div>
              ) : null}
            </footer>
          ) : null}
        </main>
      </body>
    </html>
  );
}

/** A section as rows: its title, its lines, and its total against the last of them, as the reference prints it. */
function SectionRows({
  section,
  money,
  units,
  label,
}: {
  section: QuoteDocumentSection;
  money: (minor: number) => string;
  units: Record<string, string>;
  label: string;
}) {
  const last = section.lines.length - 1;
  const discounted = section.discountMinor > 0;
  const num = (text: string | null): ReactNode =>
    text === null ? null : <span className="ltr">{text}</span>;
  return (
    <>
      <tr className="section">
        <td>{section.serial ?? ""}</td>
        <td colSpan={9} dir="auto">
          {section.title}
        </td>
      </tr>
      {section.lines.map((line, l) => (
        <tr key={l}>
          <td>{line.serial ?? ""}</td>
          <td dir="auto">{line.description}</td>
          <td>{num(line.width)}</td>
          <td>{num(line.height)}</td>
          <td>{num(line.depth)}</td>
          <td>{num(line.quantity)}</td>
          <td>{line.unit ? (units[line.unit] ?? line.unit) : ""}</td>
          <td className="num">{line.kind === "lump_sum" ? null : num(plainRate(line.rate))}</td>
          <td className="num">{money(line.amountMinor)}</td>
          <td className="num strong">{l === last && !discounted ? money(section.subtotalMinor) : ""}</td>
        </tr>
      ))}
      {discounted ? (
        <tr>
          <td />
          <td colSpan={7}>{fill(label, { section: section.title })}</td>
          <td className="num">{money(-section.discountMinor)}</td>
          <td className="num strong">{money(section.subtotalMinor)}</td>
        </tr>
      ) : null}
      {section.lines.length === 0 ? (
        <tr>
          <td colSpan={9} />
          <td className="num strong">{money(section.subtotalMinor)}</td>
        </tr>
      ) : null}
    </>
  );
}
