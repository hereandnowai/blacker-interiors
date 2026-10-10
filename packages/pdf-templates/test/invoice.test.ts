import { describe, expect, it } from "vitest";
import { renderInvoiceHtml, type InvoiceDocumentInput } from "../src/index.js";

/** The first invoice of the reference estimate's contract: 60% of 21,27,968. */
const input = (over: Partial<InvoiceDocumentInput> = {}): InvoiceDocumentInput => ({
  locale: "en",
  letterhead: {
    name: "Blacker Interiors",
    logo: null,
    bandColour: "#efe3d5",
    footerColour: "#7a4a2e",
    address: "#685, 2nd floor, Mosque complex, P.H.Road, Aminjikarai, Ch-29.",
    phone: "9884225678",
    email: null,
    website: null,
    signatoryName: "K. Kulasekaran",
    signatoryTitle: "Proprietor",
  },
  kind: "tax_invoice",
  number: "INV/26-27/0001",
  issueDate: "2026-10-10",
  dueDate: "2026-10-17",
  currency: "INR",
  seller: { taxNumber: "33AABCU9603R1ZM" },
  buyer: {
    name: "Mrs. Sangeetha",
    lines: ["216/4, Golden opulence", "Chennai"],
    taxNumber: "33AAACB1234C1Z5",
  },
  placeOfSupply: "TN",
  contractNumber: "C-2026-0001",
  label: "Main advance",
  serviceCode: "995473",
  amounts: {
    groups: [
      {
        rate: "18",
        taxableMinor: 108201750,
        components: [
          { name: "CGST", rate: "9", amountMinor: 9738158 },
          { name: "SGST", rate: "9", amountMinor: 9738157 },
        ],
      },
    ],
    taxableMinor: 108201750,
    roundingMinor: 15,
    totalMinor: 127678080,
  },
  amountInWords: "Twelve lakh seventy-six thousand seven hundred and eighty rupees and eighty paise only",
  upi: {
    uri: "upi://pay?pa=blacker%40okbank&pn=Blacker%20Interiors&am=1276780.80&cu=INR&tr=INV/26-27/0001",
    address: "blacker@okbank",
  },
  bank: {
    accountName: "Blacker Interiors",
    accountNumber: "0123 4567 8901",
    bankName: "State Bank of India",
    branch: "Aminjikarai",
    code: "SBIN0001234",
  },
  notes: "Thank you.",
  ...over,
});

/** The page without the font files and without the picture of the QR code, which are long runs of letters. */
const page = (over: Partial<InvoiceDocumentInput> = {}): string =>
  renderInvoiceHtml(input(over))
    .replace(/url\(data:font\/woff2;base64,[^)]+\)/g, "url(font)")
    .replace(/data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+/g, "data:qr");
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("the invoice as a page", () => {
  it("says who it is from and for, what it is for, the amounts with their taxes, and how to pay", () => {
    const html = page();
    expect(html.startsWith('<!doctype html><html lang="en" dir="ltr">')).toBe(true);
    expect(html).toContain("<title>Invoice INV/26-27/0001</title>");
    const words = text(html);
    expect(words).toContain("To - Mrs. Sangeetha 216/4, Golden opulence Chennai Tax number: 33AAACB1234C1Z5");
    expect(words).toContain("Invoice no.: INV/26-27/0001");
    expect(words).toContain("Date: 10 October 2026");
    expect(words).toContain("Due: 17 October 2026");
    expect(words).toContain("Contract no.: C-2026-0001");
    expect(words).toContain("Place of supply: TN");
    expect(words).toContain("Our tax number: 33AABCU9603R1ZM");
    expect(words).toContain("TAX INVOICE");
    expect(words).toContain(
      "Description HSN / SAC Tax rate Taxable amount Main advance 995473 18% ₹10,82,017.50",
    );
    expect(words).toContain("CGST 9% ₹97,381.58");
    expect(words).toContain("SGST 9% ₹97,381.57");
    expect(words).toContain("Rounding ₹0.15");
    expect(words).toContain("Total ₹12,76,780.80");
    expect(words).toContain(
      "Amount in words: Twelve lakh seventy-six thousand seven hundred and eighty rupees and eighty paise only",
    );
    expect(words).toContain("Scan to pay by UPI blacker@okbank");
    expect(words).toContain("Bank transfer Account name Blacker Interiors Account number 0123 4567 8901");
    expect(words).toContain("Bank State Bank of India, Aminjikarai Bank code SBIN0001234");
    expect(words).toContain("Notes Thank you.");
    expect(words).toContain("For Blacker Interiors K. Kulasekaran (Proprietor)");
    expect(html).toContain('<img src="data:qr" alt="UPI QR code"/>');
    expect(html).toMatchSnapshot();
  });

  it("draws the UPI text as a QR code inside the page", () => {
    const html = renderInvoiceHtml(input());
    const picture = /src="data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)"/.exec(html)?.[1] ?? "";
    const svg = Buffer.from(picture, "base64").toString("utf8");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("<path");
    // Another amount is another code.
    const other = renderInvoiceHtml(
      input({ upi: { uri: "upi://pay?pa=blacker%40okbank&am=1.00&cu=INR&tr=X", address: "blacker@okbank" } }),
    );
    expect(other).not.toContain(picture);
    // Nothing in the page is fetched from anywhere.
    expect(html).not.toMatch(/(src|href)="https?:/);
  });

  it("leaves off what is not there: no code, no tax numbers, no way to pay, no due date", () => {
    const words = text(
      page({
        kind: "proforma",
        serviceCode: null,
        seller: { taxNumber: null },
        buyer: { name: "Mrs. Sangeetha", lines: [], taxNumber: null },
        placeOfSupply: null,
        dueDate: null,
        upi: null,
        bank: null,
        notes: null,
      }),
    );
    expect(words).toContain("PROFORMA INVOICE");
    expect(words).toContain("Description Tax rate Taxable amount Main advance 18% ₹10,82,017.50");
    for (const absent of [
      "HSN",
      "Tax number",
      "Place of supply",
      "Due:",
      "Scan to pay",
      "Bank transfer",
      "Notes",
    ])
      expect(words, absent).not.toContain(absent);
  });

  it("reads right to left in Arabic with VAT, and says its fixed words in Tamil", () => {
    const arabic = page({
      locale: "ar",
      currency: "AED",
      upi: null,
      amounts: {
        groups: [
          { rate: "5", taxableMinor: 100000, components: [{ name: "VAT", rate: "5", amountMinor: 5000 }] },
        ],
        taxableMinor: 100000,
        roundingMinor: 0,
        totalMinor: 105000,
      },
    });
    expect(arabic.startsWith('<!doctype html><html lang="ar" dir="rtl">')).toBe(true);
    const words = text(arabic);
    expect(words).toContain("فاتورة ضريبية");
    expect(words).toContain("رقم الفاتورة: INV/26-27/0001");
    expect(arabic).toContain('<span class="ltr">INV/26-27/0001</span>');
    expect(words).not.toContain("CGST");
    expect(arabic).toMatchSnapshot();
    expect(text(page({ locale: "ta" }))).toContain("விலைப்பட்டியல் எண்: INV/26-27/0001");
  });

  it("keeps what people typed as text, whatever it looks like", () => {
    const html = page({ label: "<b>Advance</b>", notes: '<img src=x onerror="alert(1)">' });
    expect(html).not.toContain("<b>Advance</b>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;b&gt;Advance&lt;/b&gt;");
  });

  it("is a credit note under its own heading, against the invoice it takes back, with the reason", () => {
    const words = text(
      page({
        kind: "credit_note",
        number: "CN/26-27/0001",
        against: { number: "INV/26-27/0001", date: "2026-10-10", reason: "The loft was left out" },
        dueDate: null,
        upi: null,
        bank: null,
        notes: null,
      }),
    );
    expect(words).toContain("CREDIT NOTE");
    expect(words).toContain("Credit note no.: CN/26-27/0001");
    expect(words).toContain("Against invoice: INV/26-27/0001 (10 October 2026)");
    expect(words).toContain("Reason The loft was left out");
    expect(words).not.toContain("Invoice no.:");
    expect(words).not.toContain("Scan to pay");
  });

  it("says what is held back until handover and what is payable now, while a retention is held", () => {
    const words = text(page({ retention: { heldMinor: 6383904, payableNowMinor: 121294176 } }));
    expect(words).toContain("Total ₹12,76,780.80");
    expect(words).toContain("Held back until handover (retention) -₹63,839.04");
    expect(words).toContain("Payable now ₹12,12,941.76");
    expect(text(page())).not.toContain("Held back");
  });
});
