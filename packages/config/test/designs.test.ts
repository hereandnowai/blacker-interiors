import { describe, expect, it } from "vitest";
import {
  BUDGET_TIERS,
  createDesignSchema,
  DESIGN_STYLES,
  designSendBackSchema,
  designSteps,
  saveDesignSchema,
  STYLE_PALETTES,
} from "../src/index.js";

describe("the style library", () => {
  it("has the nine styles of the PRD, each with a palette of five colours to start from", () => {
    expect(DESIGN_STYLES).toHaveLength(9);
    expect(DESIGN_STYLES).toContain("arabic_majlis");
    for (const style of DESIGN_STYLES) {
      expect(STYLE_PALETTES[style], style).toHaveLength(5);
      for (const colour of STYLE_PALETTES[style]) expect(colour, style).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(BUDGET_TIERS).toEqual(["essential", "standard", "premium"]);
  });
});

describe("a design as it is saved", () => {
  const room = { name: "Bedroom", items: [{ description: "Wardrobe" }] };

  it("takes a name alone, and fills in what was left out", () => {
    expect(saveDesignSchema.parse({ name: "  First look  " })).toEqual({
      name: "First look",
      budgetTier: "standard",
      palette: [],
      rooms: [],
    });
    expect(createDesignSchema.parse({ name: "First look" })).toEqual({ name: "First look", furnish: false });
    // Furnished to start with: that needs a floor plan to furnish; the look and the budget may be said at once.
    const plan = "0b0f3c1e-6f0f-4f5e-9a55-0d6a3f1f2a10";
    expect(
      createDesignSchema.parse({
        name: "x",
        floorPlanId: plan,
        furnish: true,
        style: "minimal",
        budgetTier: "premium",
      }),
    ).toEqual({ name: "x", floorPlanId: plan, furnish: true, style: "minimal", budgetTier: "premium" });
    expect(createDesignSchema.safeParse({ name: "x", furnish: true }).success).toBe(false);
    expect(createDesignSchema.safeParse({ name: "x", floorPlanId: plan, style: "baroque" }).success).toBe(
      false,
    );
  });

  it("takes rooms with what was chosen for them and the modules in them", () => {
    const parsed = saveDesignSchema.parse({
      name: "First look",
      style: "indian_contemporary",
      budgetTier: "premium",
      palette: ["#FBF3E4", "#1f5c4d"],
      brief: " Warm, with brass. ",
      rooms: [
        {
          roomKey: "r1",
          name: "Bedroom",
          type: "bedroom",
          finishes: "Walnut veneer",
          lighting: "",
          notes: "  ",
          items: [
            { description: "Wardrobe", width: `7'0"`, height: "2.1 m", depth: "", quantity: "1" },
            {
              catalogItemId: "9e8d7c6b-5a4f-4e3d-9c2b-1a0f9e8d7c6b",
              description: "Bedside table",
              quantity: "2",
            },
          ],
        },
      ],
    });
    expect(parsed).toMatchObject({
      style: "indian_contemporary",
      budgetTier: "premium",
      // Colours are kept in lower case.
      palette: ["#fbf3e4", "#1f5c4d"],
      brief: "Warm, with brass.",
    });
    expect(parsed.rooms[0]).toMatchObject({
      roomKey: "r1",
      finishes: "Walnut veneer",
      // What was left empty is nothing, not an empty text.
      lighting: null,
      notes: null,
      items: [
        { description: "Wardrobe", width: `7'0"`, height: "2.1 m", depth: null, quantity: "1" },
        { description: "Bedside table", quantity: "2" },
      ],
    });
    expect(parsed.rooms[0]?.type).toBe("bedroom");
    expect(saveDesignSchema.parse({ name: "x", rooms: [room] }).rooms[0]?.items[0]?.quantity).toBe("1");
    expect(saveDesignSchema.parse({ name: "x", rooms: [room] }).rooms[0]?.type).toBe("other");
  });

  it("refuses what does not fit", () => {
    const bad: unknown[] = [
      {},
      { name: "" },
      { name: "x", style: "baroque" },
      { name: "x", budgetTier: "lavish" },
      { name: "x", palette: ["red"] },
      { name: "x", palette: Array.from({ length: 9 }, () => "#ffffff") },
      { name: "x", extra: true },
      { name: "x", rooms: [{ name: "" }] },
      { name: "x", rooms: [{ name: "Bedroom", items: [{ description: "" }] }] },
      { name: "x", rooms: [{ name: "Bedroom", items: [{ description: "Wardrobe", quantity: "0" }] }] },
      { name: "x", rooms: [{ name: "Bedroom", items: [{ description: "Wardrobe", quantity: "two" }] }] },
      {
        name: "x",
        rooms: [{ name: "Bedroom", items: [{ description: "Wardrobe", catalogItemId: "nope" }] }],
      },
      { name: "x", rooms: Array.from({ length: 61 }, () => room) },
    ];
    for (const data of bad)
      expect(saveDesignSchema.safeParse(data).success, JSON.stringify(data).slice(0, 70)).toBe(false);
    expect(createDesignSchema.safeParse({ name: "x", floorPlanId: "nope" }).success).toBe(false);
    expect(designSendBackSchema.safeParse({ note: " " }).success).toBe(false);
    expect(designSendBackSchema.parse({ note: " Too dark. " })).toEqual({ note: "Too dark." });
  });
});

describe("what may be done to a design", () => {
  it("follows its state and what the person may do", () => {
    const both = { write: true, review: true };
    expect(designSteps("draft", both)).toEqual(["save", "submit", "delete"]);
    expect(designSteps("draft", { write: false, review: true })).toEqual([]);
    expect(designSteps("in_review", both)).toEqual(["approve", "send_back"]);
    expect(designSteps("in_review", { write: true, review: false })).toEqual([]);
    expect(designSteps("approved", both)).toEqual(["reopen"]);
    expect(designSteps("approved", { write: true, review: false })).toEqual([]);
  });
});
