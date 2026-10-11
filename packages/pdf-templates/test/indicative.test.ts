import { describe, expect, it } from "vitest";
import { renderIndicativeDeckHtml, type IndicativeDeckInput } from "../src/index.js";

const input = (over: Partial<IndicativeDeckInput> = {}): IndicativeDeckInput => ({
  locale: "en",
  letterhead: {
    name: "Blacker Interiors",
    logo: null,
    bandColour: "#1f3a4d",
    footerColour: null,
    address: "12 Example Road, Chennai",
    phone: "+91 98765 00000",
    email: "hello@blacker.example",
    website: null,
    signatoryName: null,
    signatoryTitle: null,
  },
  name: "Lakshmi <N>",
  madeOn: "2026-10-11",
  style: "indian_contemporary",
  palette: ["#fbf3e4", "#e8c9a0", "javascript:alert(1)"],
  budgetTier: "standard",
  areaUnit: "sqft",
  currency: "INR",
  roomsFrom: "ai",
  rooms: [
    {
      name: "Bed room",
      type: "bedroom",
      size: `10'0" x 12'0"`,
      area: "120.00",
      range: { from: 16_200_000, to: 20_700_000 },
    },
    {
      name: "Kitchen",
      type: "kitchen",
      size: `9'0" x 10'0"`,
      area: "90.00",
      range: { from: 19_400_000, to: 24_900_000 },
    },
    { name: "Balcony", type: "balcony", size: `10'9" x 4'0"`, area: "43.00", range: null },
  ],
  totalArea: "253.00",
  total: { from: 35_600_000, to: 45_600_000 },
  ...over,
});

describe("the indicative deck", () => {
  it("says on its cover and across every sheet that it is indicative, and whom it is for", () => {
    const html = renderIndicativeDeckHtml(input());
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("Indicative, subject to site measurement");
    expect(html).toContain('<div class="draft" aria-hidden="true">Indicative</div>');
    // What a visitor typed is written as text, never as markup.
    expect(html).toContain("Prepared for Lakshmi &lt;N&gt;");
    expect(html).not.toContain("<N>");
    expect(html).toContain("11 October 2026");
    expect(html).toContain("Blacker Interiors");
  });

  it("lists the rooms with their sizes and areas, and says how they came about", () => {
    const html = renderIndicativeDeckHtml(input());
    for (const text of [
      "Bed room",
      "Bedroom",
      `10&#x27;0&quot; x 12&#x27;0&quot;`,
      "120.00",
      "All rooms together",
      "253.00",
      "Area (sq.ft)",
    ])
      expect(html).toContain(text);
    expect(html).toContain("read from the plan you sent and confirmed by you");
    expect(renderIndicativeDeckHtml(input({ roomsFrom: "typed" }))).toContain(
      "The rooms are as you typed them",
    );
  });

  it("gives the budget as ranges only, names what is priced after a visit, and says it is no quote", () => {
    const html = renderIndicativeDeckHtml(input());
    expect(html).toContain("₹1,62,000 to ₹2,07,000");
    expect(html).toContain("₹1,94,000 to ₹2,49,000");
    expect(html).toContain("After a site visit");
    // With a room left out, the sum says which rooms it is of.
    expect(html).toContain("The rooms priced above");
    expect(html).toContain("₹3,56,000 to ₹4,56,000");
    expect(html).toContain("This is a range, not a quote.");
    expect(html).toContain("Taxes are not included.");
    // Nothing priced at all: no table of nothing.
    const none = renderIndicativeDeckHtml(
      input({ total: null, rooms: input().rooms.map((room) => ({ ...room, range: null })) }),
    );
    expect(none).toContain("We will give you a range after a site visit.");
    expect(none).not.toContain("May come to");
  });

  it("shows the look that was chosen, with colours that are colours", () => {
    const html = renderIndicativeDeckHtml(input());
    expect(html).toContain("Indian contemporary");
    expect(html).toContain("Budget: Standard");
    expect(html).toContain("background-color:#fbf3e4");
    expect(html).not.toContain("javascript:");
  });

  it("is written in the reader's language and direction, in other money too", () => {
    const ar = renderIndicativeDeckHtml(
      input({
        locale: "ar",
        currency: "AED",
        areaUnit: "sqm",
        name: "ليلى",
        total: { from: 1_150_000, to: 1_280_000 },
      }),
    );
    expect(ar).toContain('<html lang="ar" dir="rtl">');
    expect(ar).toContain("عرض استرشادي");
    expect(ar).toContain("استرشادي، يخضع للقياس في الموقع");
    expect(ar).toContain("هذا نطاق وليس عرض سعر");
    const ta = renderIndicativeDeckHtml(input({ locale: "ta" }));
    expect(ta).toContain("தோராய முன்மொழிவு");
    expect(ta).toContain("இது ஒரு வரம்பு; விலைப்புள்ளி அல்ல");
  });
});
