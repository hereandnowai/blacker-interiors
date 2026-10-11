/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, formatMoney, INTL_TAG, loadMessages, type Locale } from "@designos/i18n";
import { fontFaceCss } from "./fonts.js";
import { safeColour, textOn } from "./colour.js";
import { DOCUMENT_CSS, type Letterhead } from "./letterhead.js";

/**
 * The "Indicative" deck (PRD 8; Phase 3 S14): what a visitor gets at once after sending a plan and choosing a
 * style and a budget tier. A cover, their rooms as they confirmed or typed them, the look, and what it may come
 * to as a range for each room and for all of them, never as one figure. Every sheet says "Indicative": nothing
 * here was measured on site and nothing here is a quote. Every area and amount was worked out before it got
 * here (`@designos/floorplan`, `@designos/calc`); this package only lays it out.
 */
export interface IndicativeDeckInput {
  locale: Locale;
  letterhead: Letterhead;
  /** Whom it was made for, as they typed their name. */
  name: string;
  /** The day it was made, as `YYYY-MM-DD`. */
  madeOn: string;
  /** A key of `designs.styles` and its starting colours. */
  style: string;
  palette: string[];
  /** A key of `designs.tiers`. */
  budgetTier: string;
  areaUnit: "sqft" | "sqm";
  currency: string;
  /** Whether the rooms were read from the visitor's plan and confirmed by them, or typed by them. */
  roomsFrom: "ai" | "typed";
  rooms: {
    name: string;
    /** A key of `plans.roomTypes`. */
    type: string;
    /** The two sizes as they were given ("10'0\" x 12'0\""). */
    size: string;
    area: string;
    /** The range for this room in minor units, or null when the firm prices this kind of room after a visit. */
    range: { from: number; to: number } | null;
  }[];
  totalArea: string;
  /** All priced rooms added up, in minor units; null when none could be priced. */
  total: { from: number; to: number } | null;
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));
const word = (table: Record<string, string>, key: string): string => table[key] ?? key;

const CSS = `
@page { size: 254mm 190.5mm; margin: 0; }
@page inwords { size: 254mm 190.5mm; margin: 14mm 16mm 14mm 16mm; }
html { font-size: 10.5pt; }
.sheet { width: 254mm; height: 190.5mm; display: flex; flex-direction: column; break-after: page;
  break-inside: avoid; overflow: hidden; position: relative; }
.cover .title { padding: 9mm 9mm 5mm; text-align: end; font-size: 17pt; font-weight: 700; line-height: 1.25;
  text-transform: uppercase; }
.cover .mark { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 6mm; padding: 10mm; }
.cover .mark img { max-width: 60%; max-height: 80%; object-fit: contain; }
.cover .mark .name { font-size: 40pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;
  text-align: center; }
.cover .contact { padding: 5mm 9mm 7mm; font-size: 12pt; font-weight: 700; }
.cover .contact span + span::before { content: "  |  "; }
.stamp { text-align: center; margin: 0 auto; padding: 1.5mm 4mm; border: 0.4mm solid #9b1c1c; color: #9b1c1c;
  background: #ffffff; font-weight: 700; width: fit-content; }
.draft { z-index: 2; color: rgba(110,110,110,0.16); font-size: 70pt; }
.inwords { page: inwords; }
.inwords h1 { font-size: 15pt; margin: 0 0 2mm; letter-spacing: 0.04em; text-transform: uppercase; }
h2 { font-size: 12pt; margin: 8mm 0 3mm; border-bottom: 0.3mm solid #999999; padding-bottom: 1mm; }
table.rooms { width: 100%; border-collapse: collapse; }
table.rooms th, table.rooms td { padding: 1.6mm 2mm; border-bottom: 0.2mm solid #cccccc; text-align: start;
  background: none; color: inherit; font-size: 10.5pt; }
table.rooms th { font-weight: 700; border-bottom: 0.4mm solid #666666; }
table.rooms td.num, table.rooms th.num { text-align: end; white-space: nowrap; }
table.rooms tr.sum td { font-weight: 700; border-top: 0.4mm solid #666666; border-bottom: none; }
.swatches { display: flex; flex-wrap: wrap; gap: 3mm; margin: 2mm 0; }
.swatches span { display: inline-block; width: 16mm; height: 16mm; border: 0.2mm solid #999999; }
.soft { color: #555555; }
.note { margin-top: 5mm; font-size: 9.5pt; color: #444444; }
.block { break-inside: avoid; }
ol.next { margin: 0; padding-inline-start: 6mm; }
ol.next li { margin: 1.5mm 0; }
`;

/** The indicative deck as one page of HTML (it prints on several sheets). */
export function IndicativeDeckDocument({ input }: { input: IndicativeDeckInput }) {
  const { locale, letterhead: head } = input;
  const messages = loadMessages(locale);
  const t = messages.indicativePdf;
  const unit = word(messages.plans.areaUnits, input.areaUnit);
  const tint = safeColour(head.bandColour, "#efe3d5");
  const contacts = [head.phone, head.email, head.website].filter((line) => line !== null && line !== "");
  const money = (minor: number): string => formatMoney(minor, input.currency, locale);
  const range = (r: { from: number; to: number }): string =>
    r.from === r.to ? money(r.from) : fill(t.range, { from: money(r.from), to: money(r.to) });
  const made = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${input.madeOn}T00:00:00Z`),
  );
  const later = input.rooms.filter((room) => room.range === null);

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <title>{fill(t.docTitle, { name: input.name })}</title>
        <style dangerouslySetInnerHTML={{ __html: `${fontFaceCss()}\n${DOCUMENT_CSS}\n${CSS}` }} />
      </head>
      <body>
        {/* The word across every sheet: nothing here was measured on site. */}
        <div className="draft" aria-hidden="true">
          {t.mark}
        </div>
        <main>
          <section className="sheet cover">
            <div className="title">
              <div>{t.heading}</div>
              <div dir="auto">{fill(t.forName, { name: input.name })}</div>
            </div>
            <div className="mark" style={{ backgroundColor: tint, color: textOn(tint) }}>
              {head.logo ? <img src={head.logo} alt={head.name} /> : <div className="name">{head.name}</div>}
              <div>{made}</div>
              <div className="stamp">{t.subject}</div>
            </div>
            <div className="contact">
              {head.address ? <div dir="auto">{head.address}</div> : null}
              {contacts.length > 0 ? (
                <div className="ltr" style={{ textAlign: directionOf(locale) === "rtl" ? "right" : "left" }}>
                  {contacts.map((line, i) => (
                    <span key={i}>{line}</span>
                  ))}
                </div>
              ) : null}
            </div>
          </section>

          <section className="inwords">
            <h1>{t.heading}</h1>
            <div className="soft" dir="auto">
              {fill(t.forName, { name: input.name })} · {made}
            </div>

            <div className="block">
              <h2>{t.rooms}</h2>
              <table className="rooms">
                <thead>
                  <tr>
                    <th>{t.room}</th>
                    <th>{t.kind}</th>
                    <th>{t.size}</th>
                    <th className="num">{fill(t.area, { unit })}</th>
                  </tr>
                </thead>
                <tbody>
                  {input.rooms.map((room, i) => (
                    <tr key={i}>
                      <td dir="auto">{room.name}</td>
                      <td>{word(messages.plans.roomTypes, room.type)}</td>
                      <td className="ltr">{room.size}</td>
                      <td className="num">{room.area}</td>
                    </tr>
                  ))}
                  <tr className="sum">
                    <td colSpan={3}>{t.allRooms}</td>
                    <td className="num">{input.totalArea}</td>
                  </tr>
                </tbody>
              </table>
              <p className="note">{input.roomsFrom === "ai" ? t.roomsRead : t.roomsTyped}</p>
            </div>

            <div className="block">
              <h2>{t.look}</h2>
              <div>
                <strong>{word(messages.designs.styles, input.style)}</strong> ·{" "}
                {fill(t.tier, { tier: word(messages.designs.tiers, input.budgetTier) })}
              </div>
              {input.palette.length > 0 ? (
                <div className="swatches" aria-label={t.colours}>
                  {input.palette.map((colour, i) => (
                    <span key={i} style={{ backgroundColor: safeColour(colour, "#ffffff") }} />
                  ))}
                </div>
              ) : null}
              <p className="note">{t.lookNote}</p>
            </div>

            <div className="block">
              <h2>{t.budget}</h2>
              {input.total ? (
                <table className="rooms">
                  <thead>
                    <tr>
                      <th>{t.room}</th>
                      <th className="num">{t.mayCome}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {input.rooms.map((room, i) => (
                      <tr key={i}>
                        <td dir="auto">{room.name}</td>
                        <td className="num">{room.range ? range(room.range) : t.afterVisit}</td>
                      </tr>
                    ))}
                    <tr className="sum">
                      <td>{later.length > 0 ? t.pricedRooms : t.allRooms}</td>
                      <td className="num">{range(input.total)}</td>
                    </tr>
                  </tbody>
                </table>
              ) : (
                <p>{t.noBudget}</p>
              )}
              <p className="note">{t.budgetNote}</p>
            </div>

            <div className="block">
              <h2>{t.next}</h2>
              <ol className="next">
                <li>{t.next1}</li>
                <li>{t.next2}</li>
                <li>{t.next3}</li>
              </ol>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
