/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The two lines above fix how this file's JSX is compiled, whatever runs it (see quote.tsx).
import { directionOf, formatMoney, INTL_TAG, loadMessages, type Locale } from "@designos/i18n";
import { renderSVG } from "uqr";
import { fontFaceCss } from "./fonts.js";
import { Band, DOCUMENT_CSS, Foot, type Letterhead } from "./letterhead.js";

/**
 * Everything an invoice document shows (PRD M10, Phase 4 S5): a proforma or a tax invoice for a milestone of a
 * contract. The amounts were shared out by the engine and what the invoice says about the firm, the client and how
 * to pay was fixed when it was issued; this package only lays them out and writes the fixed words in the reader's
 * language.
 */
export interface InvoiceDocumentInput {
  locale: Locale;
  letterhead: Letterhead;
  kind: "tax_invoice" | "proforma" | "credit_note";
  number: string;
  /** For a credit note: the invoice it takes back, and why. Its amounts are given as amounts of more than nothing. */
  against?: { number: string; date: string; reason: string } | null;
  /** The invoice's date and the day it falls due (`2026-10-10`). */
  issueDate: string;
  dueDate: string | null;
  currency: string;
  seller: { taxNumber: string | null };
  buyer: { name: string; lines: string[]; taxNumber: string | null };
  placeOfSupply: string | null;
  contractNumber: string;
  /** What the invoice is for: the milestone's name. */
  label: string;
  /** The HSN or SAC code of the work; null where there is none. */
  serviceCode: string | null;
  amounts: {
    groups: {
      rate: string | null;
      taxableMinor: number;
      components: { name: string; rate: string; amountMinor: number }[];
    }[];
    taxableMinor: number;
    roundingMinor: number;
    totalMinor: number;
  };
  amountInWords: string;
  /** The text of the UPI payment request, drawn as a QR code, and the UPI ID beside it; null without UPI. */
  upi: { uri: string; address: string } | null;
  bank: {
    accountName: string;
    accountNumber: string;
    bankName: string;
    branch: string | null;
    code: string | null;
  } | null;
  notes: string | null;
  /** While the contract's retention is held: what of this invoice is held back until handover, and what is to be paid now. */
  retention?: { heldMinor: number; payableNowMinor: number } | null;
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

// An invoice is one page: the spacing of the shared page is drawn in so that all its parts fit on it together.
const CSS = `
.band { min-height: 24mm; padding: 4mm 8mm; }
.meta { margin-top: 7mm; }
.block { margin-top: 5mm; }
.words { margin-top: 4mm; }
.regards { margin-top: 6mm; }
.foot { margin-top: 6mm; }
h1 { font-size: 13pt; margin: 6mm 0 3mm; text-align: center; letter-spacing: 0.04em; }
.meta .to .tax, .seller-tax { margin-top: 1.5mm; }
table.work { margin-top: 5mm; }
.pay { display: flex; gap: 8mm; align-items: flex-start; margin-top: 5mm; break-inside: avoid; }
.pay .qr { flex: none; text-align: center; font-size: 8.5pt; }
.pay .qr img { width: 32mm; height: 32mm; display: block; margin: 0 auto 1mm; }
.pay .bank td { border: none; padding: 0.4mm 3mm 0.4mm 0; }
.pay .bank td.label { color: #444444; white-space: nowrap; }
.pay h2 { margin-top: 0; }
`;

/** The invoice as one page of HTML: letterhead, who it is for, what it is for, the amounts, and how to pay. */
export function InvoiceDocument({ input }: { input: InvoiceDocumentInput }) {
  const { locale, letterhead: head } = input;
  const messages = loadMessages(locale);
  const t = messages.invoicePdf;
  const taxNames = messages.quotes.taxNames as Record<string, string>;
  const money = (minor: number): string => formatMoney(minor, input.currency, locale);
  const day = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "long", timeZone: "UTC" });
  const date = (iso: string): string => day.format(new Date(`${iso}T00:00:00Z`));
  const ltr = (text: string) => <span className="ltr">{text}</span>;
  const totalRows: [label: string, value: string, final?: boolean][] = [
    [t.taxable, money(input.amounts.taxableMinor)],
    ...input.amounts.groups.flatMap((group) =>
      group.components.map((c): [string, string] => [
        `${taxNames[c.name] ?? c.name} ${c.rate}%`,
        money(c.amountMinor),
      ]),
    ),
    ...(input.amounts.roundingMinor !== 0
      ? ([[t.rounding, money(input.amounts.roundingMinor)]] as [string, string][])
      : []),
    [t.total, money(input.amounts.totalMinor), true],
    ...(input.retention
      ? ([
          [t.retentionHeld, money(-input.retention.heldMinor)],
          [t.payableNow, money(input.retention.payableNowMinor), true],
        ] as [string, string, boolean?][])
      : []),
  ];
  // The code as a picture inside the page: nothing is fetched to draw it.
  const qr = input.upi
    ? `data:image/svg+xml;base64,${Buffer.from(renderSVG(input.upi.uri, { ecc: "M", border: 2 })).toString("base64")}`
    : null;
  const bankRows: [string, string][] = input.bank
    ? [
        [t.accountName, input.bank.accountName],
        [t.accountNumber, input.bank.accountNumber],
        [t.bankName, [input.bank.bankName, input.bank.branch].filter(Boolean).join(", ")],
        ...(input.bank.code ? ([[t.bankCode, input.bank.code]] as [string, string][]) : []),
      ]
    : [];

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
              <div className="label">{t.to} -</div>
              <div className="who" dir="auto">
                {input.buyer.name}
              </div>
              {input.buyer.lines.map((line, i) => (
                <div key={i} className="line" dir="auto">
                  {line}
                </div>
              ))}
              {input.buyer.taxNumber ? (
                <div className="line tax">
                  {t.taxNumber}: {ltr(input.buyer.taxNumber)}
                </div>
              ) : null}
            </div>
            <div className="facts">
              <div>
                {input.kind === "credit_note" ? t.creditNumber : t.number}: {ltr(input.number)}
              </div>
              <div>
                {t.date}: {date(input.issueDate)}
              </div>
              {input.dueDate ? (
                <div>
                  {t.due}: {date(input.dueDate)}
                </div>
              ) : null}
              {input.against ? (
                <div>
                  {t.againstInvoice}: {ltr(input.against.number)} ({date(input.against.date)})
                </div>
              ) : null}
              <div>
                {t.contractNo}: {ltr(input.contractNumber)}
              </div>
              {input.placeOfSupply ? (
                <div>
                  {t.placeOfSupply}: <bdi>{input.placeOfSupply}</bdi>
                </div>
              ) : null}
              {input.seller.taxNumber ? (
                <div className="seller-tax">
                  {t.ourTaxNumber}: {ltr(input.seller.taxNumber)}
                </div>
              ) : null}
            </div>
          </section>

          <h1>{t.heading[input.kind]}</h1>

          <table className="work">
            <thead>
              <tr>
                <th>{t.description}</th>
                {input.serviceCode ? <th>{t.serviceCode}</th> : null}
                <th className="num">{t.rate}</th>
                <th className="num">{t.taxable}</th>
              </tr>
            </thead>
            <tbody>
              {input.amounts.groups.map((group, i) => (
                <tr key={i}>
                  <td dir="auto">{input.label}</td>
                  {input.serviceCode ? <td>{ltr(input.serviceCode)}</td> : null}
                  <td className="num">{group.rate === null ? "" : ltr(`${group.rate}%`)}</td>
                  <td className="num">{money(group.taxableMinor)}</td>
                </tr>
              ))}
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
            <p className="words">
              {t.amountInWords}: <bdi>{input.amountInWords}</bdi>
            </p>
          </div>

          {qr || input.bank ? (
            <section className="pay">
              {qr && input.upi ? (
                <div className="qr">
                  <img src={qr} alt={t.qrAlt} />
                  <div>{t.scan}</div>
                  <div className="ltr">{input.upi.address}</div>
                </div>
              ) : null}
              {input.bank ? (
                <div>
                  <h2>{t.bank}</h2>
                  <table className="bank">
                    <tbody>
                      {bankRows.map(([label, value], i) => (
                        <tr key={i}>
                          <td className="label">{label}</td>
                          <td dir="auto">{value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          ) : null}

          {input.against ? (
            <div className="block">
              <h2>{t.reason}</h2>
              <p dir="auto">{input.against.reason}</p>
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
