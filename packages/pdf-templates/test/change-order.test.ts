import { describe, expect, it } from "vitest";
import { renderChangeOrderHtml, type ChangeOrderDocumentInput } from "../src/index.js";

const input = (over: Partial<ChangeOrderDocumentInput> = {}): ChangeOrderDocumentInput => ({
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
  to: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence", "Chennai 600029"] },
  number: "CO-1",
  title: "A swing, and no loft",
  date: "2026-10-12",
  contract: { number: "C-2026-0001", date: "2026-10-10" },
  final: false,
  currency: "INR",
  lines: [
    { description: "A swing in the balcony", effect: "add", amountMinor: 1000000 },
    { description: "The loft is left out", effect: "remove", amountMinor: 500000 },
  ],
  change: {
    taxableMinor: 500000,
    components: [
      { name: "CGST", rate: "9", amountMinor: 45000 },
      { name: "SGST", rate: "9", amountMinor: 45000 },
    ],
    totalMinor: 590000,
  },
  valueBeforeMinor: 212796800,
  valueAfterMinor: 213386800,
  afterInWords: "Twenty one lakh thirty three thousand eight hundred sixty eight rupees only",
  signed: null,
  ...over,
});
const page = (over: Partial<ChangeOrderDocumentInput> = {}): string =>
  renderChangeOrderHtml(input(over)).replace(/url\(data:font\/woff2;base64,[^)]+\)/g, "url(font)");
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("the change order as a page", () => {
  it("says what is added and taken off, what that does to the contract's value, and where to sign", () => {
    const html = page();
    expect(html).toContain("<title>Change order CO-1 to contract C-2026-0001</title>");
    const words = text(html);
    expect(words).toContain("Client - Mrs. Sangeetha 216/4, Golden opulence Chennai 600029");
    expect(words).toContain("Change order no.: CO-1");
    expect(words).toContain("Date: 12 October 2026");
    expect(words).toContain("Contract no.: C-2026-0001");
    expect(words).toContain("Contract date: 10 October 2026");
    expect(words).toContain("CHANGE ORDER A swing, and no loft");
    expect(words).toContain("1 A swing in the balcony Added ₹10,000");
    expect(words).toContain("2 The loft is left out Taken off ₹5,000");
    expect(words).toContain("Change before tax +₹5,000");
    expect(words).toContain("CGST 9% +₹450");
    expect(words).toContain("SGST 9% +₹450");
    expect(words).toContain("Change to the contract value +₹5,900");
    expect(words).toContain("Contract value before this change ₹21,27,968");
    expect(words).toContain("Contract value after this change ₹21,33,868");
    expect(words).toContain("New contract value in words: Twenty one lakh thirty three thousand");
    expect(words).toContain("Everything else in contract C-2026-0001 stays as it is.");
    expect(words).toContain("For Blacker Interiors K. Kulasekaran (Proprietor)");
    expect(words).toContain("For the client, Mrs. Sangeetha Signature and date");
    // Not agreed yet: it says so across the page.
    expect(html).toContain('<div class="draft" aria-hidden="true">Draft</div>');
    expect(html).toMatchSnapshot();
  });

  it("once agreed says who agreed and when, and is no draft", () => {
    const html = page({ final: true, signed: { byName: "Sangeetha R", on: "2026-10-14" } });
    expect(html).not.toContain('class="draft"');
    expect(text(html)).toContain("For the client, Mrs. Sangeetha Agreed by Sangeetha R on 14 October 2026.");
  });

  it("writes what it takes off the contract below nothing, and has no tax lines without tax", () => {
    const words = text(
      page({
        lines: [{ description: "The loft is left out", effect: "remove", amountMinor: 500000 }],
        change: { taxableMinor: -500000, components: [], totalMinor: -500000 },
        valueAfterMinor: 212296800,
      }),
    );
    expect(words).toContain("Change before tax -₹5,000");
    expect(words).toContain("Change to the contract value -₹5,000");
    expect(words).not.toContain("CGST");
  });

  it("reads right to left in Arabic, and in Tamil in its own words; text that could be markup is only text", () => {
    const arabic = page({ locale: "ar", title: "<b>أرجوحة</b>" });
    expect(arabic).toContain('<html lang="ar" dir="rtl">');
    expect(arabic).toContain("&lt;b&gt;أرجوحة&lt;/b&gt;");
    expect(text(arabic)).toContain("أمر تغيير");
    expect(text(arabic)).toContain("مضاف");
    const tamil = text(page({ locale: "ta" }));
    expect(tamil).toContain("மாற்ற ஆணை");
    expect(tamil).toContain("நீக்கப்பட்டது");
  });
});
