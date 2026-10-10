import { quoteContentSchema } from "@designos/config";
import type { QuoteVersionRow } from "@designos/db";
import { describe, expect, it } from "vitest";
import {
  compute,
  isComplete,
  QuoteContentError,
  shownLength,
  taxContextFromProfile,
  toHeader,
  toStored,
  toView,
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
