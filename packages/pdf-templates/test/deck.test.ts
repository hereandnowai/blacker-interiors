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
  appendix: true,
  planPicture: null,
  pictures: [],
  plan: {
    name: "Flat",
    drawn: true,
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

const PICTURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const sheets = (html: string): number => (html.match(/<section class="sheet/g) ?? []).length;

describe("the design deck", () => {
  it("says whose design it is, its look, and room by room what was chosen and what goes in", () => {
    const html = renderDeckHtml(input());
    const text = words(html);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<html lang="en" dir="ltr">');
    // The cover: whose interiors, the project, the firm in type when it has no logo, and where to find it.
    expect(text).toContain("Proposed interiors for Mrs. Sangeetha 213/4, Golden opulence Blacker Interiors");
    expect(text).toContain("DESIGN PROPOSAL");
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
    // Approved: no "Draft" on it. The firm's address and telephone are on the cover.
    expect(text).not.toContain("Draft");
    expect(text).toContain("Aminjikarai, Ch-29. 9884225678");
    // Landscape sheets, four to three: the cover and the plan as drawn. Without pictures nothing is said of views.
    expect(html).toContain("@page { size: 254mm 190.5mm; margin: 0; }");
    expect(sheets(html)).toBe(2);
    expect(text).toContain("Floor plan: Flat");
    expect(text).not.toContain("Views are indicative");
  });

  it("gives every picture a sheet with what it shows, after the drawing as it was received", () => {
    const html = renderDeckHtml(
      input({
        planPicture: { src: PICTURE },
        pictures: [
          { title: "Entrance – shoe rack", src: PICTURE },
          // This one could not be read: it gets no sheet.
          { title: "Lost", src: null },
          { title: "Living <1>", src: PICTURE },
        ],
      }),
    );
    const text = words(html);
    // The cover, the builder's drawing, ours, and two pictures.
    expect(sheets(html)).toBe(5);
    expect(html.match(/<img src="data:image\/png;base64,/g)).toHaveLength(3);
    expect(text.indexOf("Floor plan: Flat")).toBeLessThan(text.indexOf("Floor plan as drawn: Flat"));
    expect(text.indexOf("Floor plan as drawn: Flat")).toBeLessThan(text.indexOf("Entrance – shoe rack"));
    expect(text.indexOf("Entrance – shoe rack")).toBeLessThan(text.indexOf("Living &lt;1&gt;"));
    expect(text.indexOf("Living &lt;1&gt;")).toBeLessThan(text.indexOf("DESIGN PROPOSAL"));
    expect(text).not.toContain("Lost");
    expect(html).toContain('alt="Entrance – shoe rack"');
    // Said once, at the end of the pages in words.
    expect(
      text.match(/Views are indicative\. Colours and finishes may differ from what is shown\./g),
    ).toHaveLength(1);
    expect(html).toContain('<div class="indicative">');
  });

  it("can be the pictures alone, as the firm's own decks are", () => {
    const html = renderDeckHtml(
      input({ appendix: false, plan: null, rooms: [], pictures: [{ title: "Living", src: PICTURE }] }),
    );
    const text = words(html);
    expect(sheets(html)).toBe(2);
    for (const gone of ["DESIGN PROPOSAL", "The look", "Room by room", "Floor plan"])
      expect(text, gone).not.toContain(gone);
    // Under the last picture.
    expect(text).toContain("Living Views are indicative.");
  });

  it("does not draw a plan that was typed as a list, whose rooms are not where they are in the flat", () => {
    const base = input();
    const html = renderDeckHtml(input({ plan: base.plan ? { ...base.plan, drawn: false } : null }));
    expect(sheets(html)).toBe(1);
    expect(html).not.toContain("<svg");
    // Its name and area are still said, in words.
    expect(words(html)).toContain("Floor plan Flat : 285.31 sq.ft");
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
    expect(text).toContain("Draft");
    expect(text).toContain("Not yet approved");
    // Without a client the cover says what it is.
    expect(text).toContain("DESIGN PROPOSAL 213/4, Golden opulence");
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
