/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, loadMessages, type Locale } from "@designos/i18n";
import { fontFaceCss } from "./fonts.js";
import { safeColour, textOn } from "./colour.js";
import { DOCUMENT_CSS, type Letterhead } from "./letterhead.js";

/**
 * Everything the design deck says (PRD M5; Phase 3 S8 and V1), in the layout of the firm's own decks: landscape
 * sheets, four to three. A cover with the logo, whose design it is and the firm's address; the floor plan (the
 * drawing as it was received, and the plan as drawn from its own measurements); then a sheet for each picture
 * with what it shows at the top. After the pictures, unless they are left out, the pages in words: the look
 * (style, budget, colours, what the client asked for) and room by room what was chosen and what goes in. Every
 * area and size was worked out before it got here; this package only lays it out and writes the fixed words in
 * the reader's language. A design that has not been approved says "Draft" on every sheet.
 */
export interface DeckDocumentInput {
  locale: Locale;
  letterhead: Letterhead;
  project: string;
  client: string | null;
  design: {
    name: string;
    version: number;
    /** A key of the style library (`designs.styles`), or null when none was chosen. */
    style: string | null;
    /** A key of `designs.tiers`. */
    budgetTier: string;
    palette: string[];
    brief: string | null;
    approved: boolean;
  };
  areaUnit: "sqft" | "sqm";
  /** Whether the pages that list the look, the choices and the sizes follow the pictures. */
  appendix: boolean;
  /**
   * The drawing as it was received (the builder's plan) when the plan was traced over one; `src` is its `data:`
   * URI, filled in by whoever prints, and stays null when the file could not be read.
   */
  planPicture: { src: string | null } | null;
  /** A page each, in this order: what the page is called, and the picture as a `data:` URI (as above). */
  pictures: { title: string; src: string | null }[];
  /** The plan the design stands on, as lines to draw in millimetres; null without a plan or without rooms. */
  plan: {
    name: string;
    /**
     * Whether the plan is drawn on a sheet. A plan typed as a list of rooms is not: its rooms stand side by side,
     * not where they are in the flat, and a client would read that as the flat.
     */
    drawn: boolean;
    /** All rooms added up, in the area unit. */
    totalArea: string;
    box: { x: number; y: number; width: number; height: number };
    rooms: {
      name: string;
      area: string;
      points: [number, number][];
      middle: [number, number];
      width: number;
    }[];
    walls: { x1: number; y1: number; x2: number; y2: number; thickness: number }[];
    gaps: { x1: number; y1: number; x2: number; y2: number; thickness: number }[];
  } | null;
  rooms: {
    name: string;
    /** A key of `plans.roomTypes`. */
    type: string;
    area: string | null;
    /** What was chosen, by a key of `designs.aspects`, in the designer's words. */
    choices: { aspect: string; text: string }[];
    notes: string | null;
    items: { description: string; size: string | null; quantity: string }[];
  }[];
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));
const word = (table: Record<string, string>, key: string): string => table[key] ?? key;

const CSS = `
@page { size: 254mm 190.5mm; margin: 0; }
@page inwords { size: 254mm 190.5mm; margin: 14mm 16mm 14mm 16mm; }
html { font-size: 10pt; }
.sheet { width: 254mm; height: 190.5mm; padding: 6mm 9mm 8mm; display: flex; flex-direction: column;
  break-after: page; break-inside: avoid; overflow: hidden; position: relative; }
.sheet h1 { font-size: 13pt; font-weight: 700; margin: 0 0 3mm; text-transform: uppercase; letter-spacing: 0.02em; }
.sheet h1.end { text-align: end; }
.sheet h1.mid { text-align: center; }
.sheet .pic { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
.sheet .pic img { max-width: 100%; max-height: 100%; object-fit: contain; }
.sheet .pic svg { width: 100%; height: 100%; }
.sheet .small { margin-top: 2mm; font-size: 8pt; color: #555555; text-align: center; }
.cover { padding: 0; }
.cover .title { padding: 9mm 9mm 5mm; text-align: end; font-size: 17pt; font-weight: 700; line-height: 1.25;
  text-transform: uppercase; }
.cover .mark { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 6mm; padding: 10mm; }
.cover .mark img { max-width: 60%; max-height: 80%; object-fit: contain; }
.cover .mark .name { font-size: 40pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;
  text-align: center; }
.cover .contact { padding: 5mm 9mm 7mm; font-size: 12pt; font-weight: 700; }
.cover .contact span + span::before { content: "  |  "; }
.unapproved { text-align: center; margin: 0 auto; padding: 1.5mm 4mm; border: 0.4mm solid #9b1c1c;
  color: #9b1c1c; background: #ffffff; font-weight: 700; width: fit-content; }
.draft { z-index: 2; color: rgba(110,110,110,0.2); }
.inwords { page: inwords; }
.inwords h1 { font-size: 15pt; margin: 0 0 2mm; letter-spacing: 0.04em; }
h2 { font-size: 11pt; margin: 7mm 0 2.5mm; border-bottom: 0.3mm solid #999999; padding-bottom: 1mm; }
h3 { font-size: 10pt; margin: 5mm 0 1.5mm; }
.swatches { display: flex; flex-wrap: wrap; gap: 3mm; margin: 2mm 0; }
.swatch { display: flex; align-items: center; gap: 1.5mm; }
.swatch span.chip { display: inline-block; width: 9mm; height: 9mm; border: 0.2mm solid #999999; }
.text { white-space: pre-line; }
table.chosen { width: 100%; }
table.chosen td { padding: 0.8mm 0; border: none; vertical-align: top; }
table.chosen td.label { font-weight: 700; width: 32mm; padding-inline-end: 3mm; }
ul.plain { margin: 0; padding-inline-start: 5mm; }
ul.plain li { margin: 0.6mm 0; }
.room { page-break-inside: avoid; }
.soft { color: #555555; }
.indicative { margin-top: 8mm; font-size: 8pt; color: #555555; }
`;

/** The design deck as one page of HTML (it prints on several sheets). */
export function DeckDocument({ input }: { input: DeckDocumentInput }) {
  const { locale, letterhead: head, design, plan } = input;
  const messages = loadMessages(locale);
  const t = messages.deckPdf;
  const unit = word(messages.plans.areaUnits, input.areaUnit);
  const letter = plan ? Math.max(plan.box.width, plan.box.height) / 55 : 0;
  const tint = safeColour(head.bandColour, "#efe3d5");
  // A picture that could not be read has no sheet: an empty sheet with a name on it says nothing.
  const pictures = input.pictures.filter((picture) => picture.src !== null);
  const contacts = [head.phone, head.email, head.website].filter((line) => line !== null && line !== "");
  // Said once, where the pictures end: on the last of the pages in words, or under the last picture.
  const indicative = pictures.length > 0 ? t.indicative : null;

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        <meta charSet="utf-8" />
        <title>{fill(t.docTitle, { project: input.project })}</title>
        <style dangerouslySetInnerHTML={{ __html: `${fontFaceCss()}\n${DOCUMENT_CSS}\n${CSS}` }} />
      </head>
      <body>
        {design.approved ? null : (
          // The word across every sheet, as on every document that has not gone out.
          <div className="draft" aria-hidden="true">
            {t.draftMark}
          </div>
        )}
        <main>
          <section className="sheet cover">
            <div className="title">
              <div dir="auto">{input.client ? fill(t.coverFor, { name: input.client }) : t.heading}</div>
              <div dir="auto">{input.project}</div>
            </div>
            <div className="mark" style={{ backgroundColor: tint, color: textOn(tint) }}>
              {head.logo ? <img src={head.logo} alt={head.name} /> : <div className="name">{head.name}</div>}
              <div dir="auto">{fill(t.design, { name: design.name, n: design.version })}</div>
              {design.approved ? null : <div className="unapproved">{t.draft}</div>}
            </div>
            <div className="contact">
              {head.address ? <div dir="auto">{head.address}</div> : null}
              {contacts.length > 0 ? (
                // Telephone, e-mail and website read left to right in every language, and stay on the reader's side.
                <div className="ltr" style={{ textAlign: directionOf(locale) === "rtl" ? "right" : "left" }}>
                  {contacts.map((line, i) => (
                    <span key={i}>{line}</span>
                  ))}
                </div>
              ) : null}
            </div>
          </section>

          {input.planPicture?.src ? (
            <section className="sheet">
              <h1 className="mid" dir="auto">
                {plan ? fill(t.planNamed, { name: plan.name }) : t.plan}
              </h1>
              <div className="pic">
                <img src={input.planPicture.src} alt={t.plan} />
              </div>
            </section>
          ) : null}

          {plan?.drawn ? (
            <section className="sheet">
              <h1 className="mid" dir="auto">
                {fill(input.planPicture?.src ? t.planDrawn : t.planNamed, { name: plan.name })}
              </h1>
              <div className="pic">
                {/* A plan is not mirrored for a right-to-left language. */}
                <svg
                  viewBox={`${String(plan.box.x)} ${String(plan.box.y)} ${String(plan.box.width)} ${String(plan.box.height)}`}
                  direction="ltr"
                  role="img"
                  aria-label={t.plan}
                >
                  {plan.rooms.map((room, i) => (
                    <polygon
                      key={i}
                      points={room.points.map((p) => `${String(p[0])},${String(p[1])}`).join(" ")}
                      fill="#efebe3"
                    />
                  ))}
                  {plan.walls.map((wall, i) => (
                    <line
                      key={i}
                      x1={wall.x1}
                      y1={wall.y1}
                      x2={wall.x2}
                      y2={wall.y2}
                      stroke="#3f4641"
                      strokeWidth={wall.thickness}
                    />
                  ))}
                  {plan.gaps.map((gap, i) => (
                    <line
                      key={i}
                      x1={gap.x1}
                      y1={gap.y1}
                      x2={gap.x2}
                      y2={gap.y2}
                      stroke="#ffffff"
                      strokeWidth={gap.thickness * 0.8}
                    />
                  ))}
                  <g textAnchor="middle" fill="#1c1f1d">
                    {plan.rooms.map((room, i) => {
                      const size = Math.min(letter, (room.width / Math.max(4, room.name.length)) * 1.6);
                      return (
                        <text key={i} x={room.middle[0]} y={room.middle[1]} fontSize={size}>
                          <tspan x={room.middle[0]} fontWeight="700">
                            {room.name}
                          </tspan>
                          <tspan x={room.middle[0]} dy={size * 1.3}>
                            {room.area} {unit}
                          </tspan>
                        </text>
                      );
                    })}
                  </g>
                </svg>
              </div>
              <div className="small">{fill(t.planNote, { area: plan.totalArea, unit })}</div>
            </section>
          ) : null}

          {pictures.map((picture, i) => (
            <section className="sheet" key={i}>
              <h1 className="end" dir="auto">
                {picture.title}
              </h1>
              <div className="pic">
                <img src={picture.src ?? ""} alt={picture.title} />
              </div>
              {indicative && !input.appendix && i === pictures.length - 1 ? (
                <div className="small">{indicative}</div>
              ) : null}
            </section>
          ))}

          {input.appendix ? (
            <section className="inwords">
              <h1>{t.heading}</h1>
              <div dir="auto">
                <strong>{input.project}</strong>
                {input.client ? <> · {fill(t.forClient, { name: input.client })}</> : null}
              </div>
              <div dir="auto" className="soft">
                {fill(t.design, { name: design.name, n: design.version })}
              </div>

              <h2>{t.look}</h2>
              <table className="chosen">
                <tbody>
                  <tr>
                    <td className="label">{t.style}</td>
                    <td>{design.style ? word(messages.designs.styles, design.style) : t.noStyle}</td>
                  </tr>
                  <tr>
                    <td className="label">{t.budget}</td>
                    <td>{word(messages.designs.tiers, design.budgetTier)}</td>
                  </tr>
                  {plan && !plan.drawn ? (
                    <tr>
                      <td className="label">{t.plan}</td>
                      <td>
                        <span dir="auto">{plan.name}</span>
                        {": "}
                        {plan.totalArea} {unit}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
              {design.palette.length > 0 ? (
                <>
                  <h3>{t.colours}</h3>
                  <div className="swatches">
                    {design.palette
                      .filter((colour) => /^#[0-9a-fA-F]{6}$/.test(colour))
                      .map((colour, i) => (
                        <div className="swatch" key={i}>
                          <span className="chip" style={{ backgroundColor: colour }} />
                          <span className="ltr">{colour}</span>
                        </div>
                      ))}
                  </div>
                </>
              ) : null}
              {design.brief ? (
                <>
                  <h3>{t.brief}</h3>
                  <div className="text" dir="auto">
                    {design.brief}
                  </div>
                </>
              ) : null}

              {input.rooms.length > 0 ? (
                <>
                  <h2>{t.rooms}</h2>
                  {input.rooms.map((room, i) => (
                    <div className="room" key={i}>
                      <h3 dir="auto">
                        {room.name}
                        <span className="soft">
                          {" "}
                          ({word(messages.plans.roomTypes, room.type)}
                          {room.area ? `, ${room.area} ${unit}` : ""})
                        </span>
                      </h3>
                      {room.choices.length > 0 || room.notes ? (
                        <table className="chosen">
                          <tbody>
                            {room.choices.map((choice, j) => (
                              <tr key={j}>
                                <td className="label">{word(messages.designs.aspects, choice.aspect)}</td>
                                <td dir="auto">{choice.text}</td>
                              </tr>
                            ))}
                            {room.notes ? (
                              <tr>
                                <td className="label">{t.notes}</td>
                                <td dir="auto">{room.notes}</td>
                              </tr>
                            ) : null}
                          </tbody>
                        </table>
                      ) : null}
                      {room.items.length > 0 ? (
                        <>
                          <div>
                            <strong>{t.whatGoesIn}</strong>
                          </div>
                          <ul className="plain">
                            {room.items.map((item, j) => (
                              <li key={j} dir="auto">
                                {fill(t.item, { quantity: item.quantity, description: item.description })}
                                {item.size ? (
                                  <>
                                    {" "}
                                    <span className="ltr soft">{item.size}</span>
                                  </>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : null}
                    </div>
                  ))}
                </>
              ) : null}
              {indicative ? <div className="indicative">{indicative}</div> : null}
            </section>
          ) : null}
        </main>
      </body>
    </html>
  );
}
