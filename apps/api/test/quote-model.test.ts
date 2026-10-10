import { quoteContentSchema } from "@designos/config";
import type { QuoteVersionRow } from "@designos/db";
import { describe, expect, it } from "vitest";
import {
  contentFromDesign,
  compute,
  isComplete,
  QuoteContentError,
  shownLength,
  taxContextFromProfile,
  toHeader,
  toStored,
  toView,
  type CatalogueForEstimate,
} from "../src/quotes/quote-model.js";

const content = (over: Record<string, unknown> = {}) =>
  quoteContentSchema.parse({
    reference: "216/4",
    planReference: "213/4",
    rounding: "unit",
    schedule: [
      { label: "Main advance", percent: "60" },
      { label: "After dispatch", percent: "30" },
      { label: "On completion", percent: "10" },
    ],
    terms: [{ heading: "Scope", items: ["Granite , Electrical, civil and plumbing works if any, EXTRA"] }],
    sections: [
      {
        title: "Kitchen",
        serial: 1,
        lines: [
          {
            description: "Loft",
            kind: "measured",
            width: "26",
            height: "2.75",
            depth: "2",
            unit: "sqft",
            rate: "950",
          },
          {
            description: "Granite-Mid varient",
            kind: "measured",
            width: "35",
            height: "4.5",
            unit: "sqft",
            rate: "750",
          },
          { description: "Civil works", kind: "lump_sum", amount: "150000" },
        ],
      },
      {
        title: "Living",
        serial: 2,
        lines: [
          {
            description: "Balcony-Seating area",
            kind: "measured",
            width: "4",
            height: "2",
            quantity: "15",
            unit: "sqft",
            rate: "1450",
          },
          { description: "Foyer", kind: "measured", width: "4.5", height: "9.5", unit: "sqft", rate: "1350" },
          { description: "Hydraulic COT", kind: "count", quantity: "1", unit: "no", rate: "0" },
        ],
      },
    ],
    ...over,
  });

/** A stored version as the database would return it, made from typed content. */
function version(typed = content(), over: Partial<QuoteVersionRow> = {}): QuoteVersionRow {
  const tax = taxContextFromProfile({ regime: "none" }, null);
  const header = toHeader(typed, tax);
  const sections = toStored(typed, { currency: "INR", lengthUnit: "ft" });
  return {
    id: "v1",
    quoteId: "q1",
    versionNo: 1,
    status: "draft",
    currency: "INR",
    lengthUnit: "ft",
    areaUnit: "sqft",
    quantityPrecision: 2,
    totalMinor: 0,
    payableMinor: 0,
    warningCount: 0,
    updatedAt: new Date("2026-10-10T00:00:00Z"),
    submittedBy: null,
    submittedAt: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    issuedBy: null,
    issuedAt: null,
    closedBy: null,
    closedAt: null,
    closeNote: null,
    ...header,
    // The database gives a key to whatever comes without one.
    sections: sections.map((s, i) => ({
      ...s,
      id: `s${String(i)}`,
      lineage: s.lineage ?? `key-s${String(i)}`,
      lines: s.lines.map((l, j) => ({
        ...l,
        id: `s${String(i)}l${String(j)}`,
        lineage: l.lineage ?? `key-s${String(i)}l${String(j)}`,
      })),
    })),
    ...over,
  };
}

describe("typed content to stored rows", () => {
  it("stores measurements in millimetres and money in minor units, exactly", () => {
    const [kitchen] = toStored(content(), { currency: "INR", lengthUnit: "ft" });
    expect(kitchen?.lines[0]).toMatchObject({
      widthMm: "7924.800",
      heightMm: "838.200",
      depthMm: "609.600",
      rateMinor: 95000,
      amountMinor: null,
      quantity: null,
      costMinor: null,
    });
    expect(kitchen?.lines[2]).toMatchObject({ widthMm: null, rateMinor: null, amountMinor: 15000000 });
    // Metres typed for the UAE workspace.
    const metres = content({
      sections: [
        {
          title: "S",
          lines: [{ description: "Wall", kind: "measured", width: "2.438", height: "0.6", rate: "449.93" }],
        },
      ],
    });
    expect(toStored(metres, { currency: "AED", lengthUnit: "m" })[0]?.lines[0]).toMatchObject({
      widthMm: "2438.000",
      heightMm: "600.000",
      rateMinor: 44993,
    });
    expect(shownLength("7924.800", "ft")).toBe("26");
    expect(shownLength("838.200", "ft")).toBe("2.75");
    expect(shownLength("2438.000", "m")).toBe("2.438");
    expect(shownLength(null, "ft")).toBeNull();
  });

  it("keeps what a line cost when it names a catalogue item with a known cost", () => {
    const item = "0b9f7c11-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
    const typed = content({
      sections: [
        {
          title: "S",
          lines: [
            {
              description: "Loft",
              kind: "measured",
              width: "10",
              height: "2",
              rate: "950",
              catalogItemId: item,
            },
          ],
        },
      ],
    });
    const costs = new Map([[item, 70000]]);
    expect(toStored(typed, { currency: "INR", lengthUnit: "ft", costs })[0]?.lines[0]?.costMinor).toBe(70000);
    expect(toStored(typed, { currency: "INR", lengthUnit: "ft" })[0]?.lines[0]?.costMinor).toBeNull();
  });

  it("refuses money with more decimals than the currency has, saying where", () => {
    const typed = content({
      sections: [{ title: "S", lines: [{ description: "x", kind: "count", quantity: "1", rate: "10.125" }] }],
    });
    let caught: unknown;
    try {
      toStored(typed, { currency: "INR", lengthUnit: "ft" });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(QuoteContentError);
    expect(caught).toMatchObject({ code: "too_many_decimals", at: { section: 0, line: 0, field: "rate" } });
    expect(toStored(typed, { currency: "KWD", lengthUnit: "ft" })[0]?.lines[0]?.rateMinor).toBe(10125);
    const yen = content({
      sections: [{ title: "S", lines: [{ description: "x", kind: "lump_sum", amount: "10.5" }] }],
    });
    expect(() => toStored(yen, { currency: "JPY", lengthUnit: "ft" })).toThrow(QuoteContentError);
  });
});

describe("tax context from the workspace's profile", () => {
  it("maps the profile's regime, rate and states", () => {
    const blacker = {
      regime: "in_gst",
      gstin: null,
      supplierState: "TN",
      defaultRatePct: 18,
      inclusive: false,
    };
    expect(taxContextFromProfile(blacker, null)).toEqual({
      regime: "in-gst",
      pricesIncludeTax: false,
      defaultRate: "18",
      supplierState: "TN",
      placeOfSupply: "TN",
    });
    expect(taxContextFromProfile(blacker, "KA")).toMatchObject({ supplierState: "TN", placeOfSupply: "KA" });
    expect(taxContextFromProfile({ regime: "ae_vat", defaultRatePct: 5, inclusive: true }, null)).toEqual({
      regime: "ae-vat",
      pricesIncludeTax: true,
      defaultRate: "5",
    });
    expect(
      taxContextFromProfile({ regime: "us_sales_tax", defaultRatePct: "8.875", registered: false }, null),
    ).toEqual({
      regime: "us-sales-tax",
      pricesIncludeTax: false,
      defaultRate: "8.875",
      registered: false,
    });
    expect(taxContextFromProfile({}, null)).toMatchObject({ regime: "none", defaultRate: "0" });
    expect(taxContextFromProfile({ regime: "moon_tax" }, null).regime).toBe("none");
  });
});

describe("working a stored version out", () => {
  it("gives the figures and the warnings of the engine, pointing at lines by where they are", () => {
    const v = version();
    const view = toView(v, compute(v));
    expect(view.sections.map((s) => s.subtotalMinor)).toEqual([
      67925_00 + 118125_00 + 150000_00,
      21750_00 + 57712_50 + 0,
    ]);
    expect(view.sections[0]?.lines[0]).toMatchObject({
      width: "26",
      height: "2.75",
      depth: "2",
      rate: "950.00",
      measuredQuantity: "71.5",
      quantity: "71.5",
      amountMinor: 6792500,
      taxRate: null,
    });
    expect(view.sections[1]?.lines[0]).toMatchObject({
      measuredQuantity: "8",
      quantity: "15",
      statedQuantity: "15",
    });
    expect(view.totals).toMatchObject({
      totalMinor: 41551250,
      roundedMinor: 41551300,
      roundingDifferenceMinor: 50,
      payableRoundedMinor: 41551300,
      discountPercent: "0",
    });
    expect(view.schedule.map((m) => [m.label, m.amountMinor])).toEqual([
      ["Main advance", 24930780],
      ["After dispatch", 12465390],
      ["On completion", 4155130],
    ]);
    expect(view.tax).toBeNull();
    expect(view.warnings.map((w) => [w.code, w.at])).toEqual([
      ["area_mismatch", { section: 1, line: 0 }],
      ["zero_amount", { section: 1, line: 2 }],
      ["term_conflict", { section: 0, line: 1 }],
      ["term_conflict", { section: 0, line: 2 }],
      ["reference_mismatch", null],
    ]);
  });

  it("adds the workspace's tax, and uses the catalogue's tags as extra words to look for", () => {
    const tax = taxContextFromProfile({ regime: "in_gst", supplierState: "TN", defaultRatePct: 18 }, null);
    const v = version(content(), { tax: { ...tax } });
    const view = toView(v, compute(v));
    expect(view.tax?.groups[0]?.components.map((c) => c.name)).toEqual(["CGST", "SGST"]);
    expect(view.totals.payableMinor).toBe(41551250 + 7479225);
    expect(view.placeOfSupply).toBe("TN");

    const typed = content({
      terms: [{ heading: "Scope", items: ["Loft work is EXTRA."] }],
      planReference: null,
    });
    const plain = version(typed);
    expect(compute(plain).warnings.some((w) => w.code === "term_conflict")).toBe(false);
    expect(
      compute(plain, { keywords: ["loft"] }).warnings.filter((w) => w.code === "term_conflict"),
    ).toHaveLength(1);
  });

  it("warns about margin only when given limits, from the cost per unit times the quantity", () => {
    const v = version();
    const loft = v.sections[0]?.lines[0];
    if (loft) loft.costMinor = 90000; // 900 a sq.ft against a rate of 950: 5.26%
    const civil = v.sections[0]?.lines[2];
    if (civil) civil.costMinor = 10000000; // a lump sum that cost 1,00,000 of 1,50,000: 33.33%
    expect(compute(v).warnings.some((w) => w.code === "low_margin")).toBe(false);
    const margins = compute(v, { lineMarginPercent: "15", quoteMarginPercent: "30" }).warnings.filter(
      (w) => w.code === "low_margin",
    );
    expect(margins).toEqual([
      { code: "low_margin", lineId: "0:0", marginPercent: "5.26", limitPercent: "15" },
      // (67,925 + 1,50,000) charged, (64,350 + 1,00,000) of cost: 24.58%
      { code: "low_margin", lineId: null, marginPercent: "24.58", limitPercent: "30" },
    ]);
  });

  it("says which line cannot be worked out", () => {
    const typed = content({
      sections: [
        { title: "A", lines: [{ description: "ok", kind: "lump_sum", amount: "1" }] },
        { title: "B", lines: [{ description: "bad formula", kind: "formula", formula: "W +" }] },
      ],
    });
    let caught: unknown;
    try {
      compute(version(typed));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(QuoteContentError);
    expect(caught).toMatchObject({ code: "invalid_formula", at: { section: 1, line: 0 } });
    // A line that is only unfinished is not refused: it counts for nothing and is listed (see below).
    const unfinished = compute(
      version(
        content({
          terms: [],
          planReference: null,
          sections: [
            { title: "B", lines: [{ description: "no rate", kind: "measured", width: "1", height: "1" }] },
          ],
        }),
      ),
    );
    expect(isComplete(unfinished)).toBe(false);
    expect(unfinished.warnings).toEqual([{ code: "incomplete_line", lineId: "0:0", missing: "rate" }]);
    expect(isComplete(compute(version()))).toBe(true);
    const discount = content({ discount: { kind: "amount", value: "999999999" } });
    expect(() => compute(version(discount))).toThrow(/more than its amount/);
    const section = content({
      sections: [
        {
          title: "A",
          discount: { kind: "amount", value: "5" },
          lines: [{ description: "x", kind: "lump_sum", amount: "1" }],
        },
      ],
    });
    let where: unknown;
    try {
      compute(version(section));
    } catch (err) {
      where = err;
    }
    expect(where).toMatchObject({ code: "discount_too_large", at: { section: 0 } });
  });
});

describe("the first estimate of a design", () => {
  const WARDROBE = "9e8d7c6b-5a4f-4e3d-9c2b-1a0f9e8d7c6b";
  const SKIRTING = "7a1d4c2e-5b6f-4d3a-8c9e-1f2a3b4c5d6e";
  const HANDLE = "5b0c7f0e-8d1a-4c3b-9e2f-1a2b3c4d5e6f";
  const CIVIL = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const SHUTTER = "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
  const GONE = "2c3d4e5f-6a7b-4c8d-8e9f-0a1b2c3d4e5f";
  const item = (
    pricing: CatalogueForEstimate["pricing"],
    unit: string,
    more: Partial<CatalogueForEstimate> = {},
  ) => ({
    pricing,
    unit,
    measure: null,
    formula: null,
    taxCode: null,
    ...more,
  });
  const items = new Map<string, CatalogueForEstimate>([
    [WARDROBE, item("area", "sqft", { measure: "W*H", taxCode: "9403" })],
    [SKIRTING, item("running_length", "rft")],
    [HANDLE, item("unit", "no")],
    [CIVIL, item("lump_sum", "ls")],
    [SHUTTER, item("formula", "no", { formula: "(W*H + 2*H*D) * rate" })],
  ]);
  const rates = new Map([
    [WARDROBE, 145000],
    [HANDLE, 25050],
    [CIVIL, 1500000],
    [SHUTTER, 90000],
  ]);
  const line = (
    catalogItemId: string | null,
    description: string,
    quantity = "1",
    size: (string | null)[] = [],
  ) => ({
    catalogItemId,
    description,
    widthMm: size[0] ?? null,
    heightMm: size[1] ?? null,
    depthMm: size[2] ?? null,
    quantity,
  });
  const o = {
    currency: "INR",
    lengthUnit: "ft" as const,
    rates,
    items,
    limits: { sections: 60, linesPerSection: 200 },
  };

  it("makes a section of every room with something in it, each line priced the way its item is priced", () => {
    const sections = contentFromDesign(
      {
        rooms: [
          {
            name: "Bed room",
            items: [
              // Seven feet by 2.1 m, 600 mm deep: priced by area, W x H.
              line(WARDROBE, "Sliding wardrobe", "1", ["2133.600", "2100.000", "600.000"]),
              line(SKIRTING, "Skirting", "1", ["3048.000", "100.000", null]),
              line(HANDLE, "Brass handle", "6"),
              line(CIVIL, "Loft opening"),
              line(SHUTTER, "Glass shutter", "2", ["600.000", "2100.000", "20.000"]),
              line(null, "Bedside table", "2"),
              line(GONE, "Something that left the catalogue", "1.5"),
            ],
          },
          { name: "Living", items: [] },
        ],
      },
      o,
    );
    expect(sections).toEqual([
      {
        title: "Bed room",
        lines: [
          {
            description: "Sliding wardrobe",
            kind: "measured",
            width: "7",
            height: "6.89",
            depth: "1.969",
            measure: "W*H",
            unit: "sqft",
            rate: "1450",
            taxCode: "9403",
            catalogItemId: WARDROBE,
          },
          // By running length: the width alone; no rate that day, so a person prices it.
          {
            description: "Skirting",
            kind: "running_length",
            width: "10",
            unit: "rft",
            catalogItemId: SKIRTING,
          },
          {
            description: "Brass handle",
            kind: "count",
            quantity: "6",
            unit: "no",
            rate: "250.50",
            catalogItemId: HANDLE,
          },
          { description: "Loft opening", kind: "lump_sum", amount: "15000", catalogItemId: CIVIL },
          {
            description: "Glass shutter",
            kind: "formula",
            width: "1.969",
            height: "6.89",
            depth: "0.066",
            quantity: "2",
            unit: "no",
            rate: "900",
            formula: "(W*H + 2*H*D) * rate",
            catalogItemId: SHUTTER,
          },
          // Typed by the designer, or gone from the catalogue: a count without a price.
          { description: "Bedside table", kind: "count", quantity: "2", unit: "no" },
          { description: "Something that left the catalogue", kind: "count", quantity: "1.5", unit: "no" },
        ],
      },
    ]);
    // It is content the quote takes as it is.
    expect(quoteContentSchema.safeParse({ sections }).success).toBe(true);
  });

  it("writes a line that is priced by its size, or as one sum, once for each piece", () => {
    const sections = contentFromDesign(
      {
        rooms: [
          {
            name: "Kids room",
            items: [
              line(WARDROBE, "Wardrobe", "2", ["1200.000", "2100.000", null]),
              line(CIVIL, "Loft opening", "3.000"),
              // Not a whole number of pieces, or too many: one line that says so, for a person to put right.
              line(WARDROBE, "Panelling", "2.5", ["1200.000", "2100.000", null]),
              line(CIVIL, "Core cut", "25"),
            ],
          },
        ],
      },
      { ...o, lengthUnit: "mm" },
    );
    expect(sections[0]?.lines.map((l) => [l.description, l.kind, l.width ?? null])).toEqual([
      ["Wardrobe", "measured", "1200"],
      ["Wardrobe", "measured", "1200"],
      ["Loft opening", "lump_sum", null],
      ["Loft opening", "lump_sum", null],
      ["Loft opening", "lump_sum", null],
      ["Panelling (x 2.5)", "measured", "1200"],
      ["Core cut (x 25)", "lump_sum", null],
    ]);
  });

  it("is nothing when nothing goes into any room, and keeps to the quote's limits", () => {
    expect(contentFromDesign({ rooms: [{ name: "Living", items: [] }] }, o)).toEqual([]);
    const many = contentFromDesign(
      {
        rooms: Array.from({ length: 4 }, (_, i) => ({
          name: `Room ${String(i)}`,
          items: [line(null, "A"), line(null, "B"), line(null, "C")],
        })),
      },
      { ...o, limits: { sections: 3, linesPerSection: 2 } },
    );
    expect(many.map((s) => s.lines.length)).toEqual([2, 2, 2]);
  });
});
