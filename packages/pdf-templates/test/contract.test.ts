import { describe, expect, it } from "vitest";
import { renderContractHtml, type ContractDocumentInput } from "../src/index.js";

/** The reference estimate as a contract: 21,27,968 with central and state tax, 60 / 30 / 10. */
const input = (over: Partial<ContractDocumentInput> = {}): ContractDocumentInput => ({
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
  to: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence", "Chennai"] },
  number: "C-2026-0001",
  title: "Interiors for 216/4",
  date: "2026-10-10",
  quoteNumber: "Q-2026-0007",
  final: true,
  currency: "INR",
  sections: [
    {
      heading: "Parties",
      clauses: ['Between Blacker Interiors ("the Company") and Mrs. Sangeetha ("the Client").'],
    },
    {
      heading: "Scope of work",
      clauses: ["The works described in quote Q-2026-0007.", "Nothing else.\nUnless agreed in writing."],
    },
  ],
  value: {
    taxableMinor: 180336250,
    components: [
      { name: "CGST", rate: "9", amountMinor: 16230263 },
      { name: "SGST", rate: "9", amountMinor: 16230262 },
    ],
    roundingMinor: 25,
    totalMinor: 212796800,
  },
  amountInWords: "Twenty-one lakh twenty-seven thousand nine hundred and sixty-eight rupees only",
  schedule: [
    { label: "Main advance", percent: "60", amountMinor: 127678080 },
    { label: "After dispatch of materials from the factory", percent: "30", amountMinor: 63839040 },
    { label: "Within 2 days of completion", percent: "10", amountMinor: 21279680 },
  ],
  retentionPercent: null,
  signed: null,
  ...over,
});

/** The page without the font files, which are half a megabyte of letters and digits. */
const page = (over: Partial<ContractDocumentInput> = {}): string =>
  renderContractHtml(input(over)).replace(/url\(data:font\/woff2;base64,[^)]+\)/g, "url(font)");
/** The words of the page as a reader meets them, without the tags and the styles. */
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("the contract as a page", () => {
  it("carries the letterhead, the parties, the numbered wording, the value, the schedule and the signature lines", () => {
    const html = page();
    expect(html.startsWith('<!doctype html><html lang="en" dir="ltr">')).toBe(true);
    expect(html).toContain("<title>Contract C-2026-0001</title>");
    const words = text(html);
    expect(words).toContain("Client - Mrs. Sangeetha 216/4, Golden opulence Chennai");
    expect(words).toContain("Contract no.: C-2026-0001");
    expect(words).toContain("Date: 10 October 2026");
    expect(words).toContain("Quote no.: Q-2026-0007");
    expect(words).toContain("AGREEMENT Interiors for 216/4");
    expect(words).toContain(
      '1. Parties 1.1 Between Blacker Interiors ("the Company") and Mrs. Sangeetha ("the Client").',
    );
    expect(words).toContain(
      "2. Scope of work 2.1 The works described in quote Q-2026-0007. 2.2 Nothing else.",
    );
    expect(words).toContain("Value of the agreement Taxable amount ₹18,03,362.50");
    expect(words).toContain("CGST 9% ₹1,62,302.63");
    expect(words).toContain("SGST 9% ₹1,62,302.62");
    expect(words).toContain("Rounding ₹0.25");
    expect(words).toContain("Total ₹21,27,968");
    expect(words).toContain(
      "Amount in words: Twenty-one lakh twenty-seven thousand nine hundred and sixty-eight rupees only",
    );
    expect(words).toContain("Payment schedule Milestone Percent Amount Main advance 60% ₹12,76,780.80");
    expect(words).toContain("Within 2 days of completion 10% ₹2,12,796.80");
    expect(words).toContain("For Blacker Interiors K. Kulasekaran (Proprietor)");
    expect(words).toContain("For the client, Mrs. Sangeetha Signature and date");
    expect(words).toContain("#685, 2nd floor, Mosque complex, P.H.Road, Aminjikarai, Ch-29.");
    // Gone out: no "Draft"; nothing held back: no word about retention.
    expect(html).not.toContain('class="draft"');
    expect(words).not.toContain("Retention");
    expect(html).toMatchSnapshot();
  });

  it("prints Draft across one that has not gone out, and says what is held back and who signed", () => {
    const draft = page({ final: false, retentionPercent: "5" });
    expect(draft).toContain('<div class="draft" aria-hidden="true">Draft</div>');
    expect(text(draft)).toContain("Retention: 5% of each invoice is held back until handover.");
    const signed = text(page({ signed: { byName: "Sangeetha R", on: "2026-10-12" } }));
    expect(signed).toContain("For the client, Mrs. Sangeetha Signed by Sangeetha R on 12 October 2026.");
    expect(signed).not.toContain("For the client, Mrs. Sangeetha Signature and date");
  });

  it("stands without wording, schedule, tax or a signatory", () => {
    const base = input();
    const words = text(
      page({
        title: null,
        sections: [],
        schedule: [],
        value: { taxableMinor: 100000, components: [], roundingMinor: 0, totalMinor: 100000 },
        letterhead: { ...base.letterhead, signatoryName: null, signatoryTitle: null },
      }),
    );
    expect(words).toContain("AGREEMENT Value of the agreement Taxable amount ₹1,000 Total ₹1,000");
    expect(words).not.toContain("Payment schedule");
    expect(words).not.toContain("Rounding");
    expect(words).toContain("For Blacker Interiors Signature and date");
  });

  it("reads right to left in Arabic and says its fixed words in Tamil", () => {
    const arabic = page({ locale: "ar", currency: "AED" });
    expect(arabic.startsWith('<!doctype html><html lang="ar" dir="rtl">')).toBe(true);
    const words = text(arabic);
    expect(words).toContain("رقم العقد: C-2026-0001");
    expect(words).toContain("قيمة الاتفاقية");
    expect(words).toContain("جدول الدفعات");
    // Numbers that must not be turned around are isolated.
    expect(arabic).toContain('<span class="ltr">C-2026-0001</span>');
    expect(arabic).toContain('<span class="no ltr">2.1</span>');
    expect(arabic).toMatchSnapshot();
    const tamil = text(page({ locale: "ta" }));
    expect(tamil).toContain("ஒப்பந்த எண்: C-2026-0001");
    expect(tamil).toContain("ஒப்பந்தத்தின் மதிப்பு");
  });

  it("keeps what people typed as text, whatever it looks like", () => {
    const html = page({
      title: "<script>alert(1)</script>",
      sections: [{ heading: "<b>Bold</b>", clauses: ['<img src=x onerror="alert(1)">'] }],
      to: { name: "A & B <Ltd>", lines: [] },
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<b>Bold</b>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;b&gt;Bold&lt;/b&gt;");
  });

  it("lists the change orders agreed since signing, under the value that was signed", () => {
    const html = page({
      final: true,
      changes: {
        orders: [
          { number: "CO-1", title: "A swing", on: "2026-10-14", totalMinor: 1180000 },
          { number: "CO-2", title: "No loft", on: "2026-10-20", totalMinor: -590000 },
        ],
        valueNowMinor: 213386800,
      },
    });
    const words = text(html);
    expect(words).toContain("Total ₹21,27,968");
    expect(words).toContain("Change orders agreed since");
    expect(words).toContain("CO-1 : A swing 14 October 2026 +₹11,800");
    expect(words).toContain("CO-2 : No loft 20 October 2026 -₹5,900");
    expect(words).toContain("Contract value now ₹21,33,868");
    // Without any, the page says nothing about change orders.
    expect(text(page())).not.toContain("Change orders agreed since");
    expect(text(page({ changes: { orders: [], valueNowMinor: 212796800 } }))).not.toContain(
      "Contract value now",
    );
  });
});
