/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, formatMoney, INTL_TAG, loadMessages, type Locale } from "@designos/i18n";
import { fontFaceCss } from "./fonts.js";
import { Band, DOCUMENT_CSS, Foot, type Letterhead } from "./letterhead.js";

/**
 * Everything the handover pack says (PRD M13, Phase 5 S8; P5-Q16): what was built, what the contract came to
 * with its change orders, the snags and what became of them, the inspections, and the warranty. Every figure was
 * worked out before it got here; this package only lays it out and writes the fixed words in the reader's
 * language.
 */
export interface HandoverDocumentInput {
  locale: Locale;
  letterhead: Letterhead;
  project: string;
  client: string | null;
  /** The day of the handover (`2026-11-20`); null while it has not been set. */
  handedOverOn: string | null;
  /** What was built: the rooms or sections of the contract's quote, each with its lines in words. */
  work: { title: string; lines: string[] }[];
  /** The contract the work was done under; null when the project has none that is signed. */
  contract: {
    number: string;
    currency: string;
    /** As it was signed, each change order the client agreed to, and what it is worth now. */
    signedMinor: number;
    changes: { number: string; title: string; totalMinor: number }[];
    valueMinor: number;
  } | null;
  snags: {
    raised: number;
    closed: number;
    /** Those that are not closed yet. */
    open: { number: number; title: string; fixed: boolean }[];
  };
  inspections: { title: string; date: string; pass: number; fail: number; na: number; done: boolean }[];
  warrantyNotes: string | null;
  notes: string | null;
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

const CSS = `
h1 { font-size: 13pt; margin: 8mm 0 3mm; text-align: center; letter-spacing: 0.04em; }
h2 { font-size: 10.5pt; margin: 6mm 0 2mm; border-bottom: 0.3mm solid #999999; padding-bottom: 1mm; }
.who { text-align: center; margin-bottom: 4mm; }
ul.plain { margin: 0; padding-inline-start: 5mm; }
ul.plain li { margin: 0.6mm 0; }
.room { font-weight: 700; margin-top: 2mm; }
table.figures { width: 100%; }
table.figures td { padding: 0.8mm 0; }
table.figures tr.final td { font-weight: 700; border-top: 0.3mm solid #999999; }
.text { white-space: pre-line; }
.signs { display: flex; justify-content: space-between; gap: 10mm; margin-top: 16mm; }
.signs div { flex: 1; border-top: 0.3mm solid #333333; padding-top: 1.5mm; }
`;

/** The handover pack as one page of HTML (it may print on several sheets). */
export function HandoverDocument({ input }: { input: HandoverDocumentInput }) {
  const { locale, letterhead: head } = input;
  const t = loadMessages(locale).handoverPdf;
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const contract = input.contract;
  const money = (minor: number): string => formatMoney(minor, contract?.currency ?? "INR", locale);
  /** A change is written with its sign: what it adds starts with a plus. */
  const signed = (minor: number): string => `${minor > 0 ? "+" : ""}${money(minor)}`;

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <title>{fill(t.docTitle, { project: input.project })}</title>
        <style dangerouslySetInnerHTML={{ __html: `${fontFaceCss()}\n${DOCUMENT_CSS}\n${CSS}` }} />
      </head>
      <body>
        <main>
          <Band head={head} />
          <h1>{t.heading}</h1>
          <div className="who">
            <div dir="auto">
              <strong>{input.project}</strong>
            </div>
            {input.client ? <div dir="auto">{fill(t.forClient, { name: input.client })}</div> : null}
            {input.handedOverOn ? (
              <div>{fill(t.handedOverOn, { date: date(input.handedOverOn) })}</div>
            ) : null}
          </div>

          {input.work.length > 0 ? (
            <section>
              <h2>{t.work}</h2>
              {input.work.map((room, i) => (
                <div key={i}>
                  <div className="room" dir="auto">
                    {room.title}
                  </div>
                  <ul className="plain">
                    {room.lines.map((line, j) => (
                      <li key={j} dir="auto">
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ) : null}

          {contract ? (
            <section>
              <h2>
                {t.contract} <span className="ltr">{contract.number}</span>
              </h2>
              <table className="figures">
                <tbody>
                  <tr>
                    <td>{t.asSigned}</td>
                    <td className="num">{money(contract.signedMinor)}</td>
                  </tr>
                  {contract.changes.map((change, i) => (
                    <tr key={i}>
                      <td dir="auto">
                        <span className="ltr">{change.number}</span>: {change.title}
                      </td>
                      <td className="num">{signed(change.totalMinor)}</td>
                    </tr>
                  ))}
                  <tr className="final">
                    <td>{t.finalValue}</td>
                    <td className="num">{money(contract.valueMinor)}</td>
                  </tr>
                </tbody>
              </table>
            </section>
          ) : null}

          <section>
            <h2>{t.snags}</h2>
            {input.snags.raised === 0 ? (
              <p>{t.snagsNone}</p>
            ) : (
              <>
                <p>{fill(t.snagsCount, { raised: input.snags.raised, closed: input.snags.closed })}</p>
                {input.snags.open.length > 0 ? (
                  <>
                    <p>{t.snagsOpen}</p>
                    <ul className="plain">
                      {input.snags.open.map((snag) => (
                        <li key={snag.number} dir="auto">
                          {fill(t.snag, { number: snag.number })}: {snag.title}
                          {snag.fixed ? ` (${t.snagFixed})` : ""}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </>
            )}
          </section>

          {input.inspections.length > 0 ? (
            <section>
              <h2>{t.inspections}</h2>
              <ul className="plain">
                {input.inspections.map((inspection, i) => (
                  <li key={i} dir="auto">
                    {inspection.title}, {date(inspection.date)}:{" "}
                    {fill(t.inspectionCounts, {
                      pass: inspection.pass,
                      fail: inspection.fail,
                      na: inspection.na,
                    })}
                    {inspection.done ? "" : ` (${t.inspectionOpen})`}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {input.warrantyNotes ? (
            <section>
              <h2>{t.warranty}</h2>
              <p className="text" dir="auto">
                {input.warrantyNotes}
              </p>
            </section>
          ) : null}

          {input.notes ? (
            <section>
              <h2>{t.notes}</h2>
              <p className="text" dir="auto">
                {input.notes}
              </p>
            </section>
          ) : null}

          <div className="signs">
            <div>{fill(t.handedBy, { name: head.name })}</div>
            <div>{t.receivedBy}</div>
          </div>

          <Foot head={head} />
        </main>
      </body>
    </html>
  );
}
