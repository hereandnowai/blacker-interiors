import { money, moneyToFixed } from "@designos/calc";
import type { BillingSettings } from "@designos/config";
import type { ExportDocument, ExportPayment } from "@designos/db";

/**
 * The accountant's exports as text (PRD M10: accounting export, CSV and Tally XML; Phase 4 S7). Pure: the rows
 * come from the database and every figure in them is one the engine worked out; this only writes them down.
 */

/**
 * One CSV cell of text. Quotes are doubled, and a value that a spreadsheet would run as a formula (it starts with
 * =, +, - or @) gets a leading apostrophe: names and notes are what people typed.
 */
export function csvText(value: string | null | undefined): string {
  const text = value ?? "";
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Minor units as a plain number with all the currency's decimals: "-118.00". A number is not guarded as text is. */
const amount = (minor: number, currency: string): string => moneyToFixed(money(BigInt(minor), currency));

/** The byte-order mark makes spreadsheet programs read Tamil and Arabic text as UTF-8. */
const csv = (rows: string[][]): string => `\uFEFF${rows.map((row) => row.join(",")).join("\r\n")}\r\n`;

const taxOf = (doc: ExportDocument, name: string): number =>
  doc.amounts.groups
    .flatMap((g) => g.components)
    .reduce((n, c) => (c.name === name ? n + c.amountMinor : n), 0);

const DOCUMENT_COLUMNS = [
  "Type",
  "Number",
  "Date",
  "Due date",
  "Against invoice",
  "Client",
  "Client tax number",
  "Project",
  "Contract",
  "For",
  "Place of supply",
  "HSN/SAC",
  "Currency",
  "Taxable amount",
  "CGST",
  "SGST",
  "IGST",
  "VAT",
  "Sales tax",
  "Rounding",
  "Total",
  "Status",
  "Reason",
] as const;

/**
 * Tax invoices and credit notes, one row each. A credit note's amounts are negative, so that a column added up
 * gives what was billed in the end. The column names are English whatever the reader's language: the file is for
 * a program as much as for a person.
 */
export function documentsCsv(docs: readonly ExportDocument[]): string {
  return csv([
    [...DOCUMENT_COLUMNS],
    ...docs.map((d) => [
      d.type === "tax_invoice" ? "Tax invoice" : "Credit note",
      csvText(d.number),
      d.date,
      d.dueDate ?? "",
      csvText(d.againstNumber),
      csvText(d.details.buyer?.name),
      csvText(d.details.buyer?.taxNumber),
      csvText(d.projectName),
      csvText(d.contractNumber),
      csvText(d.label),
      csvText(d.details.placeOfSupply),
      csvText(d.details.serviceCode),
      d.currency,
      amount(d.amounts.taxableMinor, d.currency),
      ...(["CGST", "SGST", "IGST", "VAT", "SALES_TAX"] as const).map((name) =>
        amount(taxOf(d, name), d.currency),
      ),
      amount(d.amounts.roundingMinor, d.currency),
      amount(d.amounts.totalMinor, d.currency),
      d.status,
      csvText(d.reason),
    ]),
  ]);
}

/** Payments, one row each; one that was taken back is listed with the reason, and counts for nothing. */
export function paymentsCsv(payments: readonly ExportPayment[]): string {
  return csv([
    [
      "Receipt",
      "Date",
      "Invoice",
      "Client",
      "Project",
      "Method",
      "Reference",
      "Currency",
      "Amount",
      "Taken back",
    ],
    ...payments.map((p) => [
      csvText(p.receiptNumber),
      p.paidOn,
      csvText(p.invoiceNumber),
      csvText(p.clientName),
      csvText(p.projectName),
      p.method,
      csvText(p.reference),
      p.currency,
      amount(p.amountMinor, p.currency),
      csvText(p.voidReason),
    ]),
  ]);
}

const xml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    // What XML 1.0 cannot carry at all is left out.
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "");

/**
 * Tax invoices and credit notes as Tally vouchers to import (P4-Q11): a sales voucher debits the client's ledger
 * with the total and credits the sales ledger with the taxable amount and each tax ledger with its tax; a credit
 * note does the reverse. Tally writes a debit as a negative amount. The ledger names are the workspace's; the
 * client's ledger is the client's name. A voucher's entries add up to nothing, which is what Tally checks. A
 * document that was cancelled is not booked.
 */
export function tallyXml(docs: readonly ExportDocument[], ledgers: BillingSettings["ledgers"]): string {
  const TAX_LEDGER: Readonly<Record<string, string>> = {
    CGST: ledgers.cgst,
    SGST: ledgers.sgst,
    IGST: ledgers.igst,
    VAT: ledgers.vat,
    SALES_TAX: ledgers.vat,
  };
  const entry = (ledger: string, minor: number, currency: string): string =>
    minor === 0
      ? ""
      : [
          "     <ALLLEDGERENTRIES.LIST>",
          `      <LEDGERNAME>${xml(ledger)}</LEDGERNAME>`,
          `      <ISDEEMEDPOSITIVE>${minor < 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>`,
          `      <AMOUNT>${amount(minor, currency)}</AMOUNT>`,
          "     </ALLLEDGERENTRIES.LIST>",
        ].join("\n");
  const vouchers = docs
    .filter((d) => d.status !== "cancelled")
    .map((d) => {
      const type = d.type === "tax_invoice" ? "Sales" : "Credit Note";
      const party = d.details.buyer?.name ?? d.projectName;
      // The amounts are the engine's: an invoice's are positive (credits to sales and tax), a credit note's negative.
      const taxes = new Map<string, number>();
      for (const c of d.amounts.groups.flatMap((g) => g.components)) {
        const ledger = TAX_LEDGER[c.name] ?? c.name;
        taxes.set(ledger, (taxes.get(ledger) ?? 0) + c.amountMinor);
      }
      return [
        `    <VOUCHER VCHTYPE="${type}" ACTION="Create">`,
        `     <DATE>${d.date.replaceAll("-", "")}</DATE>`,
        `     <VOUCHERTYPENAME>${type}</VOUCHERTYPENAME>`,
        `     <VOUCHERNUMBER>${xml(d.number)}</VOUCHERNUMBER>`,
        `     <PARTYLEDGERNAME>${xml(party)}</PARTYLEDGERNAME>`,
        `     <NARRATION>${xml([d.label, d.contractNumber, d.againstNumber ?? "", d.reason ?? ""].filter(Boolean).join(" / "))}</NARRATION>`,
        entry(party, -d.amounts.totalMinor, d.currency),
        entry(ledgers.sales, d.amounts.taxableMinor, d.currency),
        ...[...taxes].map(([ledger, minor]) => entry(ledger, minor, d.currency)),
        entry(ledgers.rounding, d.amounts.roundingMinor, d.currency),
        "    </VOUCHER>",
      ]
        .filter((line) => line !== "")
        .join("\n");
    });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<ENVELOPE>",
    " <HEADER>",
    "  <TALLYREQUEST>Import Data</TALLYREQUEST>",
    " </HEADER>",
    " <BODY>",
    "  <IMPORTDATA>",
    "   <REQUESTDESC>",
    "    <REPORTNAME>Vouchers</REPORTNAME>",
    "   </REQUESTDESC>",
    "   <REQUESTDATA>",
    '   <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    ...vouchers,
    "   </TALLYMESSAGE>",
    "   </REQUESTDATA>",
    "  </IMPORTDATA>",
    " </BODY>",
    "</ENVELOPE>",
    "",
  ].join("\n");
}
