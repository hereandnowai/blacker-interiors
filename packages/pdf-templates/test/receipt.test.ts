import { describe, expect, it } from "vitest";
import { renderReceiptHtml, type ReceiptDocumentInput } from "../src/index.js";

const input = (over: Partial<ReceiptDocumentInput> = {}): ReceiptDocumentInput => ({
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
    signatoryTitle: null,
  },
  number: "RCT/26-27/0001",
  paidOn: "2026-10-12",
  currency: "INR",
  amountMinor: 50000000,
  amountInWords: "Five lakh rupees only",
  method: "upi",
  reference: "UTR123456",
  from: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence"] },
  seller: { taxNumber: "33AABCU9603R1ZM" },
  invoice: { number: "INV/26-27/0001", date: "2026-10-10" },
  notes: "First part",
  ...over,
});
const page = (over: Partial<ReceiptDocumentInput> = {}): string =>
  renderReceiptHtml(input(over)).replace(/url\(data:font\/woff2;base64,[^)]+\)/g, "url(font)");
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("the receipt as a page", () => {
  it("says from whom how much arrived, how, on which day and for which invoice", () => {
    const html = page();
    expect(html).toContain("<title>Receipt RCT/26-27/0001</title>");
    const words = text(html);
    expect(words).toContain("Received from - Mrs. Sangeetha 216/4, Golden opulence");
    expect(words).toContain("Receipt no.: RCT/26-27/0001");
    expect(words).toContain("Date: 12 October 2026");
    expect(words).toContain("RECEIPT");
    expect(words).toContain("Received with thanks the sum of ₹5,00,000");
    expect(words).toContain("Amount in words: Five lakh rupees only");
    expect(words).toContain("Paid by UPI");
    expect(words).toContain("Reference UTR123456");
    expect(words).toContain("For invoice INV/26-27/0001 (10 October 2026)");
    expect(words).toContain("Our tax number 33AABCU9603R1ZM");
    expect(words).toContain("Note First part");
    expect(words).toContain("For Blacker Interiors K. Kulasekaran");
    expect(html).toMatchSnapshot();
  });

  it("leaves off what is not there, and reads right to left in Arabic", () => {
    const words = text(page({ reference: null, notes: null, seller: { taxNumber: null }, method: "cash" }));
    expect(words).toContain("Paid by Cash");
    for (const absent of ["Reference", "Our tax number", "Note"]) expect(words, absent).not.toContain(absent);
    const arabic = page({ locale: "ar", currency: "AED" });
    expect(arabic.startsWith('<!doctype html><html lang="ar" dir="rtl">')).toBe(true);
    expect(text(arabic)).toContain("رقم الإيصال: RCT/26-27/0001");
    expect(arabic).toContain('<span class="ltr">UTR123456</span>');
    expect(text(page({ locale: "ta" }))).toContain("ரசீது எண்: RCT/26-27/0001");
  });

  it("keeps what people typed as text", () => {
    const html = page({ notes: "<b>bold</b>", reference: "<i>x</i>" });
    expect(html).not.toContain("<b>bold</b>");
    expect(html).not.toContain("<i>x</i>");
  });
});
