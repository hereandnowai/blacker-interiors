/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { safeColour, textOn } from "./colour.js";
import { FONT_STACK } from "./fonts.js";

/**
 * What every printed document of a workspace shares: the page, the type, the tables, and the letterhead with its
 * band at the top and its band at the bottom.
 */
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

export const DOCUMENT_CSS = `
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

/** The band at the top: the logo, or the workspace's name set in type. */
export function Band({ head }: { head: Letterhead }) {
  const band = safeColour(head.bandColour, "#efe3d5");
  return (
    <header className="band" style={{ background: band, color: textOn(band) }}>
      {head.logo ? <img src={head.logo} alt={head.name} /> : <span className="name">{head.name}</span>}
    </header>
  );
}

/** The band at the bottom: where to reach the firm. Nothing when the letterhead says nothing. */
export function Foot({ head }: { head: Letterhead }) {
  const foot = safeColour(head.footerColour, "#7a4a2e");
  const contacts = [head.phone, head.email, head.website].filter((value): value is string => !!value);
  if (!head.address && contacts.length === 0) return null;
  return (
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
  );
}
