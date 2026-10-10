import { describe, expect, it } from "vitest";
import {
  computeQuote,
  moneyToFixed,
  quoteWarnings,
  type LineInput,
  type QuoteInput,
  type WarningOptions,
} from "../src/index.js";
import {
  BLACKER_216_4,
  BLACKER_216_4_EXPECTED_WARNINGS,
  BLACKER_216_4_WARNING_OPTIONS,
  UAE_216_4,
  UAE_216_4_EXPECTED,
} from "./fixtures/blacker-216-4.js";

const quote = (lines: LineInput[], over: Partial<QuoteInput> = {}): QuoteInput => ({
  currency: "INR",
  lengthUnit: "ft",
  areaUnit: "sqft",
  sections: [{ id: "s", title: "Section", lines }],
  ...over,
});
const lump = (id: string, description: string, amount: string, serial?: number): LineInput => ({
  id,
  description,
  kind: "lump_sum",
  amount,
  ...(serial === undefined ? {} : { serial }),
});
const warn = (input: QuoteInput, options: WarningOptions = {}) =>
  quoteWarnings(input, computeQuote(input), options);

describe("the reference estimate (PRD 12.1)", () => {
  it("raises every warning the PRD lists, and no other", () => {
    expect(warn(BLACKER_216_4, BLACKER_216_4_WARNING_OPTIONS)).toEqual(BLACKER_216_4_EXPECTED_WARNINGS);
  });

  it("raises only what can be seen on the page when there are no terms and no plan", () => {
    expect(warn(BLACKER_216_4).map((w) => w.code)).toEqual([
      "area_mismatch",
      "area_mismatch",
      "zero_amount",
      "serial_gap",
      "serial_order",
    ]);
  });
});

describe("the same estimate for the UAE workspace (PRD 12.1, P2-Q1)", () => {
  const result = computeQuote(UAE_216_4);

  it("gives the independently worked-out totals in dirhams", () => {
    expect(Object.fromEntries(result.sections.map((s) => [s.id, moneyToFixed(s.subtotal)]))).toEqual(
      UAE_216_4_EXPECTED.sectionTotals,
    );
    expect(moneyToFixed(result.total)).toBe(UAE_216_4_EXPECTED.total);
    expect(moneyToFixed(result.rounded)).toBe(UAE_216_4_EXPECTED.total); // no rounding in this workspace
  });

  it("adds 5% VAT on top and splits what is payable 60 / 30 / 10", () => {
    expect(result.tax?.groups.map((g) => [g.rate, g.components[0]?.name, moneyToFixed(g.tax)])).toEqual([
      ["5", "VAT", UAE_216_4_EXPECTED.vat],
    ]);
    expect(moneyToFixed(result.payable)).toBe(UAE_216_4_EXPECTED.payable);
    expect(moneyToFixed(result.payableRounded)).toBe(UAE_216_4_EXPECTED.payable);
    expect(Object.fromEntries(result.schedule.map((m) => [m.id, moneyToFixed(m.amount)]))).toEqual(
      UAE_216_4_EXPECTED.schedule,
    );
  });

  it("works areas out in square metres from the same measurements", () => {
    const kitchen = result.sections[0]?.lines ?? [];
    const names = UAE_216_4.sections[0]?.lines.map((l) => l.description) ?? [];
    for (const [name, [area, rate, amount]] of Object.entries(UAE_216_4_EXPECTED.samples)) {
      const line = kitchen[names.indexOf(name)];
      expect(
        [line?.quantity, line?.rate ? moneyToFixed(line.rate) : "", line ? moneyToFixed(line.amount) : ""],
        name,
      ).toEqual([area, rate, amount]);
    }
  });

  it("still raises the two area warnings, in square metres, and the rest", () => {
    const warnings = warn(UAE_216_4);
    expect(warnings.filter((w) => w.code === "area_mismatch")).toMatchObject([
      { measured: "0.74", stated: "1.39" },
      { measured: "1.49", stated: "0.74" },
    ]);
    expect(warnings.map((w) => w.code)).toEqual([
      "area_mismatch",
      "area_mismatch",
      "zero_amount",
      "serial_gap",
      "serial_order",
    ]);
  });
});

describe("each rule", () => {
  it("area: a stated quantity that is what the measurements give is not a warning", () => {
    const line: LineInput = {
      id: "a",
      description: "Loft",
      kind: "measured",
      width: "26",
      height: "2.75",
      rate: "950",
    };
    expect(warn(quote([{ ...line, quantity: "71.50" }]))).toEqual([]);
    expect(warn(quote([{ ...line, quantity: "71.51" }]))).toEqual([
      { code: "area_mismatch", lineId: "a", measured: "71.5", stated: "71.51" },
    ]);
    // A running length is checked the same way; a count has nothing to check against.
    expect(
      warn(
        quote([
          {
            id: "r",
            description: "Skirting",
            kind: "running_length",
            width: "12",
            quantity: "14",
            rate: "10",
          },
        ]),
      ),
    ).toEqual([{ code: "area_mismatch", lineId: "r", measured: "12", stated: "14" }]);
    expect(
      warn(quote([{ id: "c", description: "Hooks", kind: "count", width: "6", quantity: "4", rate: "10" }])),
    ).toEqual([]);
  });

  it("zero: a line that charges nothing, whatever its kind", () => {
    expect(warn(quote([lump("a", "Free", "0"), lump("b", "Paid", "1")]))).toEqual([
      { code: "zero_amount", lineId: "a" },
    ]);
    expect(
      warn(
        quote([
          {
            id: "d",
            description: "Gift",
            kind: "count",
            quantity: "1",
            rate: "500",
            discount: { kind: "percent", value: "100" },
          },
        ]),
      ),
    ).toEqual([{ code: "zero_amount", lineId: "d" }]);
  });

  it("incomplete: an unfinished line of a draft is said to be that, first, and not a line at zero", () => {
    const input = quote(
      [
        { id: "a", description: "Wardrobe", kind: "measured", unit: "sqft", rate: "1500" },
        { id: "b", description: "Transport", kind: "lump_sum" },
        { id: "c", description: "Hydraulic cot", kind: "count", quantity: "1", rate: "0" },
        { id: "d", description: "Loft", kind: "measured", width: "10", height: "2", rate: "950" },
      ],
      { incomplete: "blank" },
    );
    expect(warn(input)).toEqual([
      { code: "incomplete_line", lineId: "a", missing: "measurements" },
      { code: "incomplete_line", lineId: "b", missing: "amount" },
      { code: "zero_amount", lineId: "c" },
    ]);
  });

  it("serials: gaps, order and duplicates over sections and numbered lines", () => {
    const numbered = (serials: (number | null)[]): QuoteInput => ({
      currency: "INR",
      lengthUnit: "ft",
      areaUnit: "sqft",
      sections: serials.map((serial, i) => ({
        id: `s${String(i)}`,
        serial,
        title: `S${String(i)}`,
        lines: [lump(`l${String(i)}`, "x", "1")],
      })),
    });
    expect(warn(numbered([1, 2, 3]))).toEqual([]);
    expect(warn(numbered([null, null]))).toEqual([]);
    expect(warn(numbered([3, 4, 5]))).toEqual([]); // a quote may start anywhere
    expect(warn(numbered([1, 2, 5]))).toEqual([{ code: "serial_gap", missing: [3, 4] }]);
    expect(warn(numbered([1, 3, 2]))).toEqual([{ code: "serial_order", serial: 3, before: 2 }]);
    expect(warn(numbered([2, 1, 2]))).toEqual([
      { code: "serial_duplicate", serial: 2 },
      { code: "serial_order", serial: 2, before: 1 },
    ]);
    expect(warn(numbered([1, 1000]))).toMatchObject([{ code: "serial_gap" }]);
    expect((warn(numbered([1, 1000]))[0] as { missing: number[] }).missing).toHaveLength(50); // the list is capped
  });

  it("terms: a charged line against a term that excludes the same work", () => {
    const input = quote([
      lump("g", "Granite counter top", "1000"),
      lump("t", "TRANSPORTATION charges", "500"),
      lump("p", "Plumbing", "0"),
      lump("w", "Wardrobe", "900"),
      lump("e", "Pre-electrical survey", "100"),
    ]);
    expect(
      warn(input, {
        terms: [
          "Granite and plumbing works are EXTRA.",
          "Transport is in the customer’s scope.",
          "Electrical is included.",
        ],
      }).filter((w) => w.code === "term_conflict"),
    ).toEqual([
      {
        code: "term_conflict",
        lineId: "g",
        keywords: ["granite"],
        term: "Granite and plumbing works are EXTRA.",
      },
      {
        code: "term_conflict",
        lineId: "t",
        keywords: ["transport"],
        term: "Transport is in the customer’s scope.",
      },
    ]);
    // The workspace's own words and markers replace the defaults.
    expect(
      warn(input, {
        terms: ["Wardrobe is outside this quote."],
        conflictKeywords: ["wardrobe"],
        exclusionMarkers: ["outside this quote"],
      }).filter((w) => w.code === "term_conflict"),
    ).toEqual([
      { code: "term_conflict", lineId: "w", keywords: ["wardrobe"], term: "Wardrobe is outside this quote." },
    ]);
    expect(warn(input, { terms: [] }).some((w) => w.code === "term_conflict")).toBe(false);
  });

  it("references: compared without regard to spaces and case", () => {
    const input = quote([lump("a", "x", "1")]);
    expect(warn(input, { quoteReference: "216/4", planReference: " 216 / 4 " })).toEqual([]);
    expect(warn(input, { quoteReference: "A-1", planReference: "a-1" })).toEqual([]);
    expect(warn(input, { quoteReference: "216/4", planReference: null })).toEqual([]);
    expect(warn(input, { quoteReference: "", planReference: "213/4" })).toEqual([]);
    expect(warn(input, { quoteReference: " 216/4 ", planReference: "213/4" })).toEqual([
      { code: "reference_mismatch", quote: "216/4", plan: "213/4" },
    ]);
  });

  it("margin: lines and the quote against the workspace's limits, where costs are known", () => {
    const input = quote([
      lump("a", "Wardrobe", "1000"),
      lump("b", "Loft", "1000"),
      lump("c", "Free", "0"),
      lump("d", "No cost known", "500"),
    ]);
    const options: WarningOptions = {
      costs: { a: "900", b: "700", c: "10" },
      lineMarginPercent: "15",
      quoteMarginPercent: "25",
    };
    expect(warn(input, options).filter((w) => w.code === "low_margin")).toEqual([
      { code: "low_margin", lineId: "a", marginPercent: "10", limitPercent: "15" },
      // 2000 charged over the three costed lines, 1610 of cost: 19.5%
      { code: "low_margin", lineId: null, marginPercent: "19.5", limitPercent: "25" },
    ]);
    expect(
      warn(input, { costs: { a: "1200" }, lineMarginPercent: "0" }).filter((w) => w.code === "low_margin"),
    ).toEqual([{ code: "low_margin", lineId: "a", marginPercent: "-20", limitPercent: "0" }]);
    // No limits, or no costs: no margin warnings.
    expect(warn(input, { costs: { a: "900" } }).some((w) => w.code === "low_margin")).toBe(false);
    expect(
      warn(input, { lineMarginPercent: "15", quoteMarginPercent: "25" }).some((w) => w.code === "low_margin"),
    ).toBe(false);
    expect(
      warn(input, { costs: { c: "10" }, quoteMarginPercent: "25" }).some((w) => w.code === "low_margin"),
    ).toBe(false);
  });
});
