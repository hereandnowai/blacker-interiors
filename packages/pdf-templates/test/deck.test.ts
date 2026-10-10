import { describe, expect, it } from "vitest";
import { renderDeckHtml, type DeckDocumentInput } from "../src/index.js";

const input = (over: Partial<DeckDocumentInput> = {}): DeckDocumentInput => ({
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
  project: "213/4, Golden opulence",
  client: "Mrs. Sangeetha",
  design: {
    name: "Warm and plain",
    version: 2,
    style: "indian_contemporary",
    budgetTier: "premium",
    palette: ["#fbf3e4", "#1f5c4d", "javascript:alert(1)"],
    brief: "Warm wood, brass handles.",
    approved: true,
  },
  areaUnit: "sqft",
  plan: {
    name: "Flat",
    totalArea: "285.31",
    box: { x: -200, y: -200, width: 7300, height: 5000 },
    rooms: [
      {
        name: "Bed room",
        area: "120.00",
        points: [
          [150, 150],
          [3198, 150],
          [3198, 3807.6],
          [150, 3807.6],
        ],
        middle: [1674, 1978.8],
        width: 3048,
      },
      {
        name: "Living",
        area: "165.31",
        points: [
          [3348, 150],
          [6853.2, 150],
          [6853.2, 4531.5],
          [3348, 4531.5],
        ],
        middle: [5100.6, 2340.75],
        width: 3505.2,
      },
    ],
    walls: [{ x1: 0, y1: 75, x2: 3348, y2: 75, thickness: 150 }],
    gaps: [{ x1: 1000, y1: 75, x2: 1900, y2: 75, thickness: 150 }],
  },
  rooms: [
    {
      name: "Bed room",
      type: "bedroom",
      area: "120.00",
      choices: [
        { aspect: "finishes", text: "Walnut veneer" },
        { aspect: "lighting", text: "Warm cove light" },
      ],
      notes: "Keep the window wall free.",
      items: [
        { description: "Sliding wardrobe", size: `7'0" x 6'10.7" x 2'0"`, quantity: "1" },
        { description: "Bedside table", size: null, quantity: "2" },
      ],
    },
    { name: "Living", type: "living", area: "165.31", choices: [], notes: null, items: [] },
  ],
  ...over,
});
/** The page as a reader would see it: tags and styles taken out, spaces folded. */
const words = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("the design deck", () => {
  it("says whose design it is, its look, and room by room what was chosen and what goes in", () => {
    const html = renderDeckHtml(input());
    const text = words(html);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(text).toContain("DESIGN PROPOSAL");
    expect(text).toContain("213/4, Golden opulence");
    expect(text).toContain("Prepared for Mrs. Sangeetha");
    expect(text).toContain("Warm and plain, version 2");
    expect(text).toContain("Style Indian contemporary");
    expect(text).toContain("Budget Premium");
    expect(text).toContain("#fbf3e4");
    expect(text).toContain("What you asked for Warm wood, brass handles.");
    expect(text).toContain("All rooms together: 285.31 sq.ft.");
    expect(text).toMatch(/Bed room \( ?Bedroom, 120\.00 sq\.ft ?\)/);
    expect(text).toContain("Finishes Walnut veneer");
    expect(text).toContain("Lighting Warm cove light");
    expect(text).toContain("Notes Keep the window wall free.");
    expect(text).toContain(`1 x Sliding wardrobe 7'0" x 6'10.7" x 2'0"`);
    expect(text).toContain("2 x Bedside table");
    // Approved: no "Draft" on it. The letterhead's address is at the foot.
    expect(text).not.toContain("Draft");
    expect(text).toContain("Aminjikarai");
  });

  it("draws the plan from its own measurements, and takes only colours as colours", () => {
    const html = renderDeckHtml(input());
    expect(html).toContain('viewBox="-200 -200 7300 5000"');
    expect(html).toContain('points="150,150 3198,150 3198,3807.6 150,3807.6"');
    expect(html).toContain('stroke-width="150"');
    // The door is a lighter stretch of its wall.
    expect(html).toContain('stroke="#ffffff"');
    expect(html.match(/class="chip"/g)).toHaveLength(2);
    expect(html).not.toContain("javascript:");
  });

  it("says Draft until the design is approved, and leaves out what there is none of", () => {
    const base = input();
    const text = words(
      renderDeckHtml(
        input({
          client: null,
          design: { ...base.design, approved: false, style: null, palette: [], brief: null },
          plan: null,
          rooms: [],
        }),
      ),
    );
    expect(text).toContain("Draft Not yet approved");
    expect(text).toContain("Style Not chosen yet");
    for (const gone of ["Prepared for", "Colours", "What you asked for", "Floor plan", "Room by room"])
      expect(text, gone).not.toContain(gone);
  });

  it("reads right to left in Arabic, with the plan left as it is, and in Tamil", () => {
    const arabic = renderDeckHtml(input({ locale: "ar", areaUnit: "sqm" }));
    expect(arabic).toContain('<html lang="ar" dir="rtl">');
    expect(arabic).toContain("مقترح التصميم");
    expect(arabic).toContain("هندي معاصر");
    expect(arabic).toContain('direction="ltr"');
    expect(words(arabic)).toContain("العدد 2: Bedside table");
    const tamil = words(renderDeckHtml(input({ locale: "ta" })));
    expect(tamil).toContain("வடிவமைப்பு முன்மொழிவு");
    expect(tamil).toContain("இந்திய சமகாலம்");
  });
});
