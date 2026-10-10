import { describe, expect, it } from "vitest";
import { renderHandoverHtml, type HandoverDocumentInput } from "../src/index.js";

const input = (over: Partial<HandoverDocumentInput> = {}): HandoverDocumentInput => ({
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
  project: "216/4, Golden opulence",
  client: "Mrs. Sangeetha",
  handedOverOn: "2026-11-20",
  work: [
    { title: "Bedroom 1", lines: ["Wardrobe, 3 doors", "Loft"] },
    { title: "Kitchen", lines: ["Base and wall units"] },
  ],
  contract: {
    number: "C-2026-0001",
    currency: "INR",
    signedMinor: 11800000,
    changes: [
      { number: "CO-1", title: "A swing in the balcony", totalMinor: 590000 },
      { number: "CO-2", title: "The loft is left out", totalMinor: -236000 },
    ],
    valueMinor: 12154000,
  },
  snags: {
    raised: 3,
    closed: 1,
    open: [
      { number: 2, title: "Skirting gap", fixed: true },
      { number: 3, title: "Handle loose", fixed: false },
    ],
  },
  inspections: [{ title: "Before handover", date: "2026-11-18", pass: 8, fail: 1, na: 1, done: true }],
  warrantyNotes: "Hardware: 5 years from the maker.\nWoodwork: 1 year.",
  notes: "Two sets of keys handed over.",
  ...over,
});

const page = (over: Partial<HandoverDocumentInput> = {}): string =>
  renderHandoverHtml(input(over)).replace(/url\(data:font\/woff2;base64,[^)]+\)/g, "url(font)");
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");

describe("the handover pack as a page", () => {
  it("says what was built, what the contract came to, and what is left to close", () => {
    const html = page();
    expect(html).toContain("<title>Handover: 216/4, Golden opulence</title>");
    const words = text(html);
    expect(words).toContain(
      "HANDOVER 216/4, Golden opulence For Mrs. Sangeetha Handed over on 20 November 2026",
    );
    expect(words).toContain("What was built Bedroom 1 Wardrobe, 3 doors Loft Kitchen Base and wall units");
    expect(words).toContain("Contract C-2026-0001 Contract value as signed ₹1,18,000");
    expect(words).toContain("CO-1 : A swing in the balcony +₹5,900");
    expect(words).toContain("CO-2 : The loft is left out -₹2,360");
    expect(words).toContain("Final contract value ₹1,21,540");
    expect(words).toContain("Snags 3 raised, 1 closed. Still to be closed:");
    expect(words).toContain("Snag 2: Skirting gap (fixed, to be checked)");
    expect(words).toContain("Snag 3: Handle loose");
    expect(words).toContain("Before handover, 18 November 2026: 8 passed, 1 failed, 1 not applicable");
    expect(words).toContain("Warranty Hardware: 5 years from the maker. Woodwork: 1 year.");
    expect(words).toContain("Notes Two sets of keys handed over.");
    expect(words).toContain("Handed over by, for Blacker Interiors Received by, for the client");
    expect(html).toMatchSnapshot();
  });

  it("leaves off what is not there", () => {
    const words = text(
      page({
        client: null,
        handedOverOn: null,
        work: [],
        contract: null,
        snags: { raised: 0, closed: 0, open: [] },
        inspections: [],
        warrantyNotes: null,
        notes: null,
      }),
    );
    expect(words).toContain("No snags were raised.");
    for (const absent of [
      "For Mrs",
      "Handed over on",
      "What was built",
      "Contract",
      "Inspections",
      "Warranty",
      "Notes",
    ])
      expect(words).not.toContain(absent);
  });

  it("is written in the reader's language, right to left in Arabic", () => {
    const tamil = page({ locale: "ta" });
    expect(tamil).toContain('<html lang="ta" dir="ltr">');
    expect(text(tamil)).toContain("இறுதி ஒப்பந்த மதிப்பு");
    const arabic = page({ locale: "ar" });
    expect(arabic).toContain('<html lang="ar" dir="rtl">');
    expect(text(arabic)).toContain("قيمة العقد النهائية");
    expect(
      text(
        page({
          inspections: [{ title: "Kitchen", date: "2026-11-18", pass: 1, fail: 0, na: 0, done: false }],
        }),
      ),
    ).toContain("(not finished)");
  });
});
