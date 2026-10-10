import { DEFAULT_BILLING_SETTINGS } from "@designos/config";
import type { ExportDocument, ExportPayment } from "@designos/db";
import { describe, expect, it } from "vitest";
import { csvText, documentsCsv, paymentsCsv, tallyXml } from "../src/billing/exports.js";

const BOM = String.fromCharCode(0xfeff);
const INVOICE: ExportDocument = {
  type: "tax_invoice",
  number: "INV/26-27/0001",
  date: "2026-10-10",
  dueDate: "2026-10-17",
  againstNumber: null,
  projectName: "216/4, Anna Nagar",
  contractNumber: "C/26-27/0001",
  label: "Advance",
  currency: "INR",
  amounts: {
    groups: [
      {
        rate: "18",
        taxableMinor: 60000,
        components: [
          { name: "CGST", rate: "9", amountMinor: 5400 },
          { name: "SGST", rate: "9", amountMinor: 5400 },
        ],
      },
    ],
    taxableMinor: 60000,
    taxMinor: 10800,
    roundingMinor: 0,
    totalMinor: 70800,
  },
  details: {
    buyer: { name: 'Sangeetha "Sangi" R & Sons', lines: [], taxNumber: "33ABCDE1234F1Z5" },
    placeOfSupply: "Tamil Nadu",
    serviceCode: "995473",
  },
  status: "part_paid",
  reason: null,
};
const CREDIT: ExportDocument = {
  ...INVOICE,
  type: "credit_note",
  number: "CN/26-27/0001",
  date: "2026-10-11",
  dueDate: null,
  againstNumber: "INV/26-27/0001",
  amounts: {
    groups: [
      {
        rate: "18",
        taxableMinor: -10000,
        components: [
          { name: "CGST", rate: "9", amountMinor: -900 },
          { name: "SGST", rate: "9", amountMinor: -900 },
        ],
      },
    ],
    taxableMinor: -10000,
    taxMinor: -1800,
    roundingMinor: 0,
    totalMinor: -11800,
  },
  status: "issued",
  reason: "=SUM(A1) one shelf less",
};
const lines = (text: string): string[] => text.split("\r\n");

describe("csvText", () => {
  it("quotes what has a comma, a quote or a line break, and leaves the rest as it is", () => {
    expect(csvText("Advance")).toBe("Advance");
    expect(csvText("216/4, Anna Nagar")).toBe('"216/4, Anna Nagar"');
    expect(csvText('the "big" one')).toBe('"the ""big"" one"');
    expect(csvText("two\nlines")).toBe('"two\nlines"');
    expect(csvText(null)).toBe("");
    expect(csvText(undefined)).toBe("");
  });

  it("stops a spreadsheet from running what someone typed as a formula", () => {
    for (const start of ["=", "+", "-", "@"]) expect(csvText(`${start}1+1`)).toBe(`'${start}1+1`);
    expect(csvText('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`);
  });
});

describe("documentsCsv", () => {
  const text = documentsCsv([INVOICE, CREDIT]);

  it("starts with the mark that says UTF-8, then the column names, then a row each", () => {
    expect(text.startsWith(`${BOM}Type,Number,Date,Due date,Against invoice,Client,`)).toBe(true);
    expect(text.endsWith("\r\n")).toBe(true);
    expect(lines(text)).toHaveLength(4);
  });

  it("writes an invoice with each tax in its own column", () => {
    expect(lines(text)[1]).toBe(
      [
        "Tax invoice",
        "INV/26-27/0001",
        "2026-10-10",
        "2026-10-17",
        "",
        '"Sangeetha ""Sangi"" R & Sons"',
        "33ABCDE1234F1Z5",
        '"216/4, Anna Nagar"',
        "C/26-27/0001",
        "Advance",
        "Tamil Nadu",
        "995473",
        "INR",
        "600.00",
        "54.00",
        "54.00",
        "0.00",
        "0.00",
        "0.00",
        "0.00",
        "708.00",
        "part_paid",
        "",
      ].join(","),
    );
  });

  it("writes a credit note with negative amounts, so that a column adds up to what was billed", () => {
    const row = lines(text)[2] ?? "";
    expect(row.startsWith("Credit note,CN/26-27/0001,2026-10-11,,INV/26-27/0001,")).toBe(true);
    // A negative amount is a number, not text: it is not guarded as a formula is.
    expect(row).toContain(",INR,-100.00,-9.00,-9.00,0.00,0.00,0.00,0.00,-118.00,issued,");
    expect(row.endsWith(",'=SUM(A1) one shelf less")).toBe(true);
  });

  it("uses the decimals of the currency", () => {
    const kwd = documentsCsv([{ ...INVOICE, currency: "KWD", details: {} }]);
    expect(lines(kwd)[1]).toContain(",KWD,60.000,5.400,5.400,");
    expect(lines(kwd)[1]).toContain(",70.800,part_paid,");
  });

  it("is only the column names when there is nothing in the range", () => {
    expect(lines(documentsCsv([]))).toHaveLength(2);
  });
});

describe("paymentsCsv", () => {
  const PAYMENT: ExportPayment = {
    receiptNumber: "RCT/26-27/0001",
    paidOn: "2026-10-10",
    invoiceNumber: "INV/26-27/0001",
    clientName: "Sangeetha R",
    projectName: "216/4, Anna Nagar",
    method: "upi",
    reference: "+919884225678",
    amountMinor: 30000,
    currency: "INR",
    voidReason: null,
  };

  it("writes a row for each payment, and says why one was taken back", () => {
    const text = paymentsCsv([
      PAYMENT,
      { ...PAYMENT, receiptNumber: "RCT/26-27/0002", voidReason: "Typed twice" },
    ]);
    expect(lines(text)[0]).toBe(
      `${BOM}Receipt,Date,Invoice,Client,Project,Method,Reference,Currency,Amount,Taken back`,
    );
    expect(lines(text)[1]).toBe(
      `RCT/26-27/0001,2026-10-10,INV/26-27/0001,Sangeetha R,"216/4, Anna Nagar",upi,'+919884225678,INR,300.00,`,
    );
    expect(lines(text)[2]?.endsWith(",INR,300.00,Typed twice")).toBe(true);
  });
});

describe("tallyXml", () => {
  const LEDGERS = { ...DEFAULT_BILLING_SETTINGS.ledgers, sales: "Interior Works <Sales>" };
  const text = tallyXml([INVOICE, CREDIT], LEDGERS);
  const vouchers = text.split("<VOUCHER ").slice(1);
  const amounts = (voucher: string): number[] =>
    [...voucher.matchAll(/<AMOUNT>(-?\d+\.\d+)<\/AMOUNT>/g)].map((m) => Math.round(Number(m[1]) * 100));

  it("is an import of vouchers, one for each document", () => {
    expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE>')).toBe(true);
    expect(text).toContain("<TALLYREQUEST>Import Data</TALLYREQUEST>");
    expect(text).toContain("<REPORTNAME>Vouchers</REPORTNAME>");
    expect(vouchers).toHaveLength(2);
    expect(text.trimEnd().endsWith("</ENVELOPE>")).toBe(true);
  });

  it("debits the client with the total and credits sales and each tax, adding up to nothing", () => {
    const sales = vouchers[0] ?? "";
    expect(sales).toContain('VCHTYPE="Sales" ACTION="Create"');
    expect(sales).toContain("<DATE>20261010</DATE>");
    expect(sales).toContain("<VOUCHERNUMBER>INV/26-27/0001</VOUCHERNUMBER>");
    expect(sales).toContain("<PARTYLEDGERNAME>Sangeetha &quot;Sangi&quot; R &amp; Sons</PARTYLEDGERNAME>");
    expect(sales).toContain(
      [
        "<LEDGERNAME>Sangeetha &quot;Sangi&quot; R &amp; Sons</LEDGERNAME>",
        "<ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>",
        "<AMOUNT>-708.00</AMOUNT>",
      ].join("\n      "),
    );
    expect(sales).toContain(
      [
        "<LEDGERNAME>Interior Works &lt;Sales&gt;</LEDGERNAME>",
        "<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>",
        "<AMOUNT>600.00</AMOUNT>",
      ].join("\n      "),
    );
    expect(amounts(sales)).toEqual([-70800, 60000, 5400, 5400]);
    expect(amounts(sales).reduce((a, b) => a + b, 0)).toBe(0);
    // Nothing was rounded, so there is no entry for rounding.
    expect(sales).not.toContain("Round Off");
  });

  it("writes a credit note the other way round", () => {
    const credit = vouchers[1] ?? "";
    expect(credit).toContain('VCHTYPE="Credit Note" ACTION="Create"');
    expect(credit).toContain(
      "<NARRATION>Advance / C/26-27/0001 / INV/26-27/0001 / =SUM(A1) one shelf less</NARRATION>",
    );
    expect(amounts(credit)).toEqual([11800, -10000, -900, -900]);
    expect(credit).toContain("<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>\n      <AMOUNT>118.00</AMOUNT>");
  });

  it("adds up the same tax across rates into its one ledger, and books rounding", () => {
    const two = tallyXml(
      [
        {
          ...INVOICE,
          details: {},
          amounts: {
            groups: [
              {
                rate: "18",
                taxableMinor: 10000,
                components: [{ name: "IGST", rate: "18", amountMinor: 1800 }],
              },
              {
                rate: "12",
                taxableMinor: 10000,
                components: [{ name: "IGST", rate: "12", amountMinor: 1200 }],
              },
              { rate: null, taxableMinor: 5000, components: [] },
            ],
            taxableMinor: 25000,
            taxMinor: 3000,
            roundingMinor: 50,
            totalMinor: 28050,
          },
        },
      ],
      DEFAULT_BILLING_SETTINGS.ledgers,
    );
    // Without the client's name on the invoice, the project's name stands for the ledger.
    expect(two).toContain("<PARTYLEDGERNAME>216/4, Anna Nagar</PARTYLEDGERNAME>");
    expect(amounts(two)).toEqual([-28050, 25000, 3000, 50]);
    expect(two).toContain("<LEDGERNAME>IGST</LEDGERNAME>");
    expect(two).toContain("<LEDGERNAME>Round Off</LEDGERNAME>");
  });

  it("does not book a document that was cancelled", () => {
    const none = tallyXml([{ ...INVOICE, status: "cancelled" }], LEDGERS);
    expect(none).not.toContain("<VOUCHER");
    expect(none).toContain("<TALLYMESSAGE");
  });

  it("leaves out what XML cannot carry", () => {
    const odd = tallyXml(
      [{ ...INVOICE, label: `Adv${String.fromCharCode(1)}ance ${String.fromCodePoint(0x1f600)}` }],
      LEDGERS,
    );
    expect(odd).toContain(`<NARRATION>Advance ${String.fromCodePoint(0x1f600)} / C/26-27/0001</NARRATION>`);
  });
});
