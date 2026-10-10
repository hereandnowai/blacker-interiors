import { describe, expect, it } from "vitest";
import { luminance, safeColour, textOn } from "../src/colour.js";
import { FONT_STACK, fontFaceCss } from "../src/fonts.js";
import { pageFooterHtml, renderQuoteHtml, type QuoteDocumentInput } from "../src/index.js";

/** A cut of the reference estimate: two rooms, a numbered item, tax on top, 60 / 30 / 10. */
const input = (over: Partial<QuoteDocumentInput> = {}): QuoteDocumentInput => ({
  locale: "en",
  letterhead: {
    name: "Blacker Interiors",
    logo: null,
    bandColour: "#efe3d5",
    footerColour: "#7a4a2e",
    address: "#685, 2nd floor, Mosque complex, P.H.Road, Aminjikarai, Ch-29.",
    phone: "9884225678",
    email: "hello@blacker.example",
    website: "www.blacker.example",
    signatoryName: "K. Kulasekaran",
    signatoryTitle: "Proprietor",
  },
  to: { name: "Mrs. Sangeetha", lines: ["216/4, Golden opulence", "Chennai"] },
  number: "Q-2026-0007",
  title: "Revised Estimate as per design",
  versionNo: 1,
  final: true,
  currency: "INR",
  issueDate: "2026-10-01",
  validUntil: "2026-10-16",
  reference: "216/4",
  notes: null,
  sections: [
    {
      serial: 1,
      title: "Kitchen",
      discountMinor: 0,
      subtotalMinor: 21792500,
      lines: [
        {
          serial: null,
          description: "Loft",
          kind: "measured",
          width: "26",
          height: "2.75",
          depth: "2",
          quantity: "71.5",
          unit: "sqft",
          rate: "950.00",
          amountMinor: 6792500,
        },
        {
          serial: null,
          description: "Civil works-Demolishing,Plumbing,Electrical,Depris disposing",
          kind: "lump_sum",
          width: null,
          height: null,
          depth: null,
          quantity: null,
          unit: null,
          rate: null,
          amountMinor: 15000000,
        },
      ],
    },
    {
      serial: null,
      title: "Miscellaneous",
      discountMinor: 0,
      subtotalMinor: 795000,
      lines: [
        {
          serial: 8,
          description: "Curtain Rods-SS Rods",
          kind: "lump_sum",
          width: null,
          height: null,
          depth: null,
          quantity: "7",
          unit: "no",
          rate: null,
          amountMinor: 795000,
        },
      ],
    },
  ],
  totals: {
    grossMinor: 22587500,
    discountMinor: 0,
    totalMinor: 22587500,
    roundedMinor: 22587500,
    payableMinor: 26653250,
    payableRoundedMinor: 26653300,
    payableRoundingDifferenceMinor: 50,
  },
  tax: {
    pricesIncludeTax: false,
    groups: [
      {
        components: [
          { name: "CGST", rate: "9", amountMinor: 2032875 },
          { name: "SGST", rate: "9", amountMinor: 2032875 },
        ],
      },
    ],
  },
  amountInWords: "Two lakh sixty-six thousand five hundred and thirty-three rupees only",
  schedule: [
    { label: "Main advance", percent: "60", amountMinor: 15991980 },
    { label: "After dispatch of materials from the factory", percent: "30", amountMinor: 7995990 },
    { label: "Within 2 days from the date of completion", percent: "10", amountMinor: 2665330 },
  ],
  materials: [{ label: "Hinge and TC", value: "EBCO soft close" }],
  terms: [
    { heading: "Taxes", items: ["GST 18% EXTRA as applicable."] },
    { heading: "Scope", items: ["Granite , Electrical, civil and plumbing works if any, EXTRA"] },
  ],
  ...over,
});

/** The page without the font files, which are half a megabyte of letters and digits. */
const page = (over: Partial<QuoteDocumentInput> = {}): string =>
  renderQuoteHtml(input(over)).replace(/url\(data:font\/woff2;base64,[^)]+\)/g, "url(font)");
/** The words of the page as a reader would meet them. */
const text = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("the quote as a page", () => {
  it("is laid out like the reference estimate, in English", () => {
    const html = page();
    expect(html.startsWith('<!doctype html><html lang="en" dir="ltr">')).toBe(true);
    expect(html).toContain("<title>Quote Q-2026-0007</title>");
    const words = text(html);
    expect(words).toContain("To - Mrs. Sangeetha 216/4, Golden opulence Chennai");
    expect(words).toContain("Date: 1 October 2026");
    expect(words).toContain("Quote no.: Q-2026-0007");
    expect(words).toContain("Valid until: 16 October 2026");
    expect(words).toContain("Sub – Revised Estimate as per design");
    expect(words).toContain("Sl. no. Description Measurements Area Unit Rate Total amount Grand total");
    // A measured line with its area, unit and rate; the room's total stands against its last line.
    expect(words).toContain("Loft 26 2.75 2 71.5 sq.ft 950 ₹67,925");
    expect(words).toMatch(
      /Civil works-Demolishing,Plumbing,Electrical,Depris disposing\s+₹1,50,000 ₹2,17,925/,
    );
    // An item with a number of its own, and a count next to a lump sum.
    expect(words).toMatch(/8 Curtain Rods-SS Rods\s+7 no\.\s+₹7,950 ₹7,950/);
    expect(words).toContain("Total before tax ₹2,25,875");
    expect(words).toContain("CGST 9% ₹20,328.75");
    expect(words).toContain("SGST 9% ₹20,328.75");
    expect(words).toContain("Total payable ₹2,66,532.50");
    expect(words).toContain("Rounding ₹0.50");
    expect(words).toContain("Total payable, rounded ₹2,66,533");
    expect(words).toContain(
      "Amount in words – Two lakh sixty-six thousand five hundred and thirty-three rupees only",
    );
    expect(words).toContain("Payment schedule Milestone Percent Amount Main advance 60% ₹1,59,919.80");
    expect(words).toContain("Material details Hinge and TC EBCO soft close");
    expect(words).toContain("Terms & Conditions Taxes * GST 18% EXTRA as applicable. Scope * Granite");
    expect(words).toContain("Thanks & Regards, K. Kulasekaran (Proprietor)");
    expect(words).toContain("#685, 2nd floor, Mosque complex, P.H.Road, Aminjikarai, Ch-29.");
    expect(words).toContain("9884225678 hello@blacker.example www.blacker.example");
    // The name is set in type while there is no logo; an issued quote carries no "Draft".
    expect(html).toContain('<span class="name">Blacker Interiors</span>');
    expect(html).not.toContain('class="draft"');
    expect(html).toMatchSnapshot();
  });

  it("reads right to left in Arabic, with numbers kept left to right", () => {
    const html = page({ locale: "ar", currency: "AED", tax: null });
    expect(html.startsWith('<!doctype html><html lang="ar" dir="rtl">')).toBe(true);
    const words = text(html);
    expect(words).toContain("إلى - Mrs. Sangeetha");
    expect(words).toContain("رقم عرض السعر: Q-2026-0007");
    expect(words).toContain("الشروط والأحكام");
    expect(words).toContain("المبلغ كتابةً");
    expect(words).not.toContain("CGST");
    // Measurements and the quote number are isolated so that they are not turned around.
    expect(html).toContain('<span class="ltr">2.75</span>');
    expect(html).toContain('<span class="ltr">Q-2026-0007</span>');
    expect(words).toMatch(/الإجمالي /); // no tax on top: the total is simply the total
    expect(html).toMatchSnapshot();
  });

  it("says Tamil labels in Tamil", () => {
    const words = text(page({ locale: "ta" }));
    expect(words).toContain("பெறுநர் - Mrs. Sangeetha");
    expect(words).toContain("விதிமுறைகள் மற்றும் நிபந்தனைகள்");
  });

  it("prints Draft across a version that has not gone out, and the version from the second on", () => {
    const html = page({ final: false, versionNo: 3 });
    expect(html).toContain('<div class="draft" aria-hidden="true">Draft</div>');
    expect(text(html)).toContain("Quote no.: Q-2026-0007 (Version 3)");
  });

  it("shows discounts, a section's own discount, prices that include tax, notes and an empty room", () => {
    const base = input();
    const kitchen = base.sections[0];
    if (!kitchen) throw new Error("no kitchen");
    const html = page({
      sections: [
        { ...kitchen, discountMinor: 50000, subtotalMinor: 21742500 },
        { serial: 2, title: "Balcony", discountMinor: 0, subtotalMinor: 0, lines: [] },
      ],
      totals: { ...base.totals, discountMinor: 150000 },
      tax: { pricesIncludeTax: true, groups: [] },
      notes: "As discussed on site.\nSubject to final measurements.",
      schedule: [],
      materials: [],
      terms: [],
    });
    const words = text(html);
    expect(words).toContain("Discount on Kitchen -₹500 ₹2,17,425");
    expect(words).toContain("Total before discounts ₹2,25,875 Discount -₹1,500 Total ₹2,25,875");
    expect(words).toContain("Prices include tax.");
    expect(words).not.toContain("Total before tax");
    expect(words).toContain("Notes As discussed on site. Subject to final measurements.");
    expect(words).toMatch(/2 Balcony\s+₹0/);
    expect(words).not.toContain("Payment schedule");
    expect(words).not.toContain("Material details");
    expect(words).not.toContain("Terms & Conditions");
  });

  it("keeps what people typed from becoming markup, and a workspace's colours from becoming style rules", () => {
    const html = page({
      title: '<script>alert("x")</script>',
      to: { name: "</td><img src=x onerror=alert(1)>", lines: [] },
      letterhead: {
        ...input().letterhead,
        logo: "data:image/png;base64,iVBORw0KGgo=",
        bandColour: "red;} body{display:none",
        footerColour: "#123",
        signatoryName: null,
        address: null,
        phone: null,
        email: null,
        website: null,
      },
    });
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("display:none");
    expect(html).toContain("background:#efe3d5"); // the fallback band
    expect(html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="Blacker Interiors"/>');
    // Nothing to sign with and nowhere to write to: no regards and no footer band.
    expect(html).not.toContain('class="regards"');
    expect(html).not.toContain('class="foot"');
  });

  it("is the same page for the same input", () => {
    expect(renderQuoteHtml(input())).toBe(renderQuoteHtml(input()));
  });
});

describe("fonts and colours", () => {
  it("embeds every script's font, regular and bold, and names them in one stack", () => {
    const css = fontFaceCss();
    expect(css.match(/@font-face/g)).toHaveLength(10);
    expect(css).toMatch(
      /font-family:"Noto Sans Arabic";font-style:normal;font-weight:700;src:url\(data:font\/woff2;base64,/,
    );
    expect(css).not.toContain("http");
    expect(fontFaceCss()).toBe(css); // read once
    expect(FONT_STACK).toBe(
      '"Noto Sans", "Noto Sans Ext", "Noto Sans Tamil", "Noto Sans Arabic", "Noto Sans Devanagari", sans-serif',
    );
    expect(renderQuoteHtml(input())).toContain(css);
  });

  it("lets only a plain hex colour through, and writes on it in black or white", () => {
    expect(safeColour("#EFE3D5", "#000000")).toBe("#efe3d5");
    for (const bad of ["efe3d5", "#efe3d", "rgb(1,2,3)", "#efe3d5;", null, 5])
      expect(safeColour(bad, "#ffffff")).toBe("#ffffff");
    expect(luminance("#ffffff")).toBeCloseTo(1, 5);
    expect(luminance("#000000")).toBe(0);
    expect(textOn("#efe3d5")).toBe("#111111");
    expect(textOn("#7a4a2e")).toBe("#ffffff");
    const html = renderQuoteHtml(input());
    expect(html).toContain("background:#efe3d5;color:#111111");
    expect(html).toContain("background:#7a4a2e;color:#ffffff");
  });

  it("numbers the pages in the reader's language", () => {
    expect(pageFooterHtml("en")).toContain(
      'Page <span class="pageNumber"></span> of <span class="totalPages"></span>',
    );
    expect(pageFooterHtml("ar")).toContain('صفحة <span class="pageNumber"></span> من');
  });
});
