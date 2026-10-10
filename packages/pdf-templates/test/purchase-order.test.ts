import { describe, expect, it } from "vitest";
import { renderPurchaseOrderHtml, type PurchaseOrderDocumentInput } from "../src/index.js";

const input = (over: Partial<PurchaseOrderDocumentInput> = {}): PurchaseOrderDocumentInput => ({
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
  vendor: { name: "Sharon Ply Mart", lines: ["12, Timber Street, Chennai"], taxNumber: "33AAACS1234A1Z5" },
  number: "PO/26-27/0001",
  date: "2026-10-10",
  expectedOn: "2026-10-17",
  deliverTo: "Main store",
  projectName: "216/4, Golden opulence",
  buyerTaxNumber: "33AABCU9603R1ZM",
  currency: "INR",
  lines: [
    {
      description: "Plywood 18 mm",
      vendorCode: "SP-18",
      packLabel: "8 x 4 sheet",
      packSize: "32",
      unit: "sqft",
      packs: "12",
      priceMinor: 240000,
      amountMinor: 2880000,
    },
    {
      description: "Soft-close hinge",
      vendorCode: null,
      packLabel: null,
      packSize: "50",
      unit: "no",
      packs: "2.5",
      priceMinor: 125050,
      amountMinor: 312625,
    },
  ],
  amounts: {
    taxableMinor: 3192625,
    components: [
      { name: "CGST", rate: "9", amountMinor: 287337 },
      { name: "SGST", rate: "9", amountMinor: 287336 },
    ],
    totalMinor: 3767298,
  },
  amountInWords: "Thirty-seven thousand six hundred and seventy-two rupees and ninety-eight paise only",
  notes: "Deliver before noon.",
  ...over,
});
const page = (over: Partial<PurchaseOrderDocumentInput> = {}): string =>
  renderPurchaseOrderHtml(input(over)).replace(/url\(data:font\/woff2;base64,[^)]+\)/g, "url(font)");
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("the purchase order as a page", () => {
  it("says who orders what from whom, by the pack, where it goes and what it comes to", () => {
    const html = page();
    expect(html).toContain("<title>Purchase order PO/26-27/0001</title>");
    const words = text(html);
    expect(words).toContain("To - Sharon Ply Mart 12, Timber Street, Chennai Tax number: 33AAACS1234A1Z5");
    expect(words).toContain("Order no.: PO/26-27/0001");
    expect(words).toContain("Date: 10 October 2026");
    expect(words).toContain("Wanted by: 17 October 2026");
    expect(words).toContain("Our tax number: 33AABCU9603R1ZM");
    expect(words).toContain("PURCHASE ORDER");
    expect(words).toContain("Deliver to: Main store · For project: 216/4, Golden opulence");
    expect(words).toContain("1 Plywood 18 mm SP-18 8 x 4 sheet 32 sq.ft 12 ₹2,400 ₹28,800");
    expect(words).toContain("2 Soft-close hinge 50 no. 2.5 ₹1,250.50 ₹3,126.25");
    expect(words).toContain("Total before tax ₹31,926.25");
    expect(words).toContain("CGST 9% ₹2,873.37");
    expect(words).toContain("SGST 9% ₹2,873.36");
    expect(words).toContain("Order total ₹37,672.98");
    expect(words).toContain("Amount in words: Thirty-seven thousand six hundred and seventy-two rupees");
    expect(words).toContain("Deliver before noon.");
    expect(words).toContain("For Blacker Interiors K. Kulasekaran");
    expect(html).not.toContain('class="draft"');
    expect(html).toMatchSnapshot();
  });

  it("prints Draft across one that has not been placed, and leaves off what is not there", () => {
    const html = page({
      number: null,
      expectedOn: null,
      deliverTo: null,
      projectName: null,
      buyerTaxNumber: null,
      notes: null,
      vendor: { name: "Sharon Ply Mart", lines: [], taxNumber: null },
      amounts: { taxableMinor: 3192625, components: [], totalMinor: 3192625 },
    });
    expect(html).toContain("<title>Purchase order (draft)</title>");
    expect(html).toContain('<div class="draft" aria-hidden="true">Draft</div>');
    const words = text(html);
    for (const absent of ["Order no.", "Wanted by", "Deliver to", "For project", "Tax number", "CGST"])
      expect(words).not.toContain(absent);
    expect(words).toContain("Order total ₹31,926.25");
  });

  it("reads right to left in Arabic, and in Tamil in its own words; text that could be markup is only text", () => {
    const arabic = page({ locale: "ar", notes: "<b>قبل الظهر</b>" });
    expect(arabic).toContain('<html lang="ar" dir="rtl">');
    expect(arabic).toContain("&lt;b&gt;قبل الظهر&lt;/b&gt;");
    expect(text(arabic)).toContain("أمر شراء");
    expect(text(page({ locale: "ta" }))).toContain("கொள்முதல் ஆணை");
  });
});
