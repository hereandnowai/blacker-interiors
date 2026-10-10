/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, loadMessages, type Locale } from "@designos/i18n";
import { fontFaceCss } from "./fonts.js";
import { Band, DOCUMENT_CSS, Foot, type Letterhead } from "./letterhead.js";

/**
 * Everything the design deck says (PRD M5; Phase 3 S8): whose design it is, its look (style, budget, colours,
 * what the client asked for), the floor plan drawn from its own measurements, and room by room what was chosen
 * and what goes in. Every area and size was worked out before it got here; this package only lays it out and
 * writes the fixed words in the reader's language. A design that has not been approved says "Draft".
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
  /** The plan the design stands on, as lines to draw in millimetres; null without a plan or without rooms. */
  plan: {
    name: string;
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
h1 { font-size: 15pt; margin: 10mm 0 3mm; text-align: center; letter-spacing: 0.04em; }
h2 { font-size: 11pt; margin: 7mm 0 2.5mm; border-bottom: 0.3mm solid #999999; padding-bottom: 1mm; }
h3 { font-size: 10pt; margin: 5mm 0 1.5mm; }
.who { text-align: center; margin-bottom: 5mm; }
.unapproved { text-align: center; margin: 2mm auto 4mm; padding: 1.5mm 4mm; border: 0.4mm solid #9b1c1c;
  color: #9b1c1c; font-weight: 700; width: fit-content; }
.swatches { display: flex; flex-wrap: wrap; gap: 3mm; margin: 2mm 0; }
.swatch { display: flex; align-items: center; gap: 1.5mm; }
.swatch span.chip { display: inline-block; width: 9mm; height: 9mm; border: 0.2mm solid #999999; }
.text { white-space: pre-line; }
table.chosen { width: 100%; }
table.chosen td { padding: 0.8mm 0; border: none; vertical-align: top; }
table.chosen td.label { font-weight: 700; width: 32mm; padding-inline-end: 3mm; }
ul.plain { margin: 0; padding-inline-start: 5mm; }
ul.plain li { margin: 0.6mm 0; }
.plan { page-break-before: always; }
.plan svg { width: 100%; height: auto; max-height: 190mm; }
.room { page-break-inside: avoid; }
.soft { color: #555555; }
`;

/** The design deck as one page of HTML (it prints on several sheets). */
export function DeckDocument({ input }: { input: DeckDocumentInput }) {
  const { locale, letterhead: head, design, plan } = input;
  const messages = loadMessages(locale);
  const t = messages.deckPdf;
  const unit = word(messages.plans.areaUnits, input.areaUnit);
  const letter = plan ? Math.max(plan.box.width, plan.box.height) / 55 : 0;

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
            <div dir="auto">{fill(t.design, { name: design.name, n: design.version })}</div>
          </div>
          {design.approved ? null : (
            <>
              {/* The word across the page, as on every document that has not gone out. */}
              <div className="draft" aria-hidden="true">
                {t.draftMark}
              </div>
              <div className="unapproved">{t.draft}</div>
            </>
          )}

          <section>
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
          </section>

          {plan ? (
            <section className="plan">
              <h2>{t.plan}</h2>
              <div className="soft">{fill(t.planNote, { area: plan.totalArea, unit })}</div>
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
            </section>
          ) : null}

          {input.rooms.length > 0 ? (
            <section>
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
            </section>
          ) : null}
          <Foot head={head} />
        </main>
      </body>
    </html>
  );
}
