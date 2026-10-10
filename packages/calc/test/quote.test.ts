import { describe, expect, it } from "vitest";
import { CalcError, computeQuote, moneyToFixed, type LineInput, type QuoteInput } from "../src/index.js";
import { BLACKER_216_4, BLACKER_216_4_EXPECTED } from "./fixtures/blacker-216-4.js";

const quote = (lines: LineInput[], over: Partial<QuoteInput> = {}): QuoteInput => ({
  currency: "INR",
  lengthUnit: "ft",
  areaUnit: "sqft",
  sections: [{ id: "s", title: "Section", lines }],
  ...over,
});
const line = (over: Partial<LineInput>): LineInput => ({
  id: "l1",
  description: "Line",
  kind: "measured",
  ...over,
});
const one = (over: Partial<LineInput>, q: Partial<QuoteInput> = {}) => {
  const result = computeQuote(quote([line(over)], q)).sections[0]?.lines[0];
  if (!result) throw new Error("no line");
  return { ...result, amount: moneyToFixed(result.amount) };
};

describe("the reference estimate (PRD 12.1)", () => {
  const result = computeQuote(BLACKER_216_4);

  it("gives every section its printed total", () => {
    const totals = Object.fromEntries(result.sections.map((s) => [s.id, moneyToFixed(s.subtotal)]));
    expect(totals).toEqual(BLACKER_216_4_EXPECTED.sectionTotals);
  });

  it("gives the grand total and its rounding to the whole rupee", () => {
    expect(moneyToFixed(result.total)).toBe(BLACKER_216_4_EXPECTED.grandTotal);
    expect(moneyToFixed(result.rounded)).toBe(BLACKER_216_4_EXPECTED.rounded);
    expect(moneyToFixed(result.roundingDifference)).toBe(BLACKER_216_4_EXPECTED.roundingDifference);
    expect(result.currency).toBe("INR");
  });

  it("works the printed areas out from the measurements, and keeps a stated area that differs", () => {
    const byName = (section: string, description: string) => {
      const s = BLACKER_216_4.sections.find((x) => x.id === section);
      const index = s?.lines.findIndex((l) => l.description === description) ?? -1;
      return result.sections.find((x) => x.id === section)?.lines[index];
    };
    expect(byName("kitchen", "Loft")).toMatchObject({ measuredQuantity: "71.5", quantity: "71.5" });
    expect(byName("living", "Foyer")).toMatchObject({ measuredQuantity: "42.75", quantity: "42.75" });
    expect(moneyToFixed(byName("living", "Foyer")?.amount ?? { minor: 0n, currency: "INR" })).toBe(
      "57712.50",
    );
    expect(byName("kitchen", "Granite-Mid varient")).toMatchObject({ measuredQuantity: "157.5" });
    // The two lines whose printed area is not what the measurements give:
    expect(byName("living", "Balcony-Seating area")).toMatchObject({ measuredQuantity: "8", quantity: "15" });
    expect(byName("bedroom-3", "Bathroom-Vanity units-2nos")).toMatchObject({
      measuredQuantity: "16",
      quantity: "8",
    });
    expect(byName("living", "Falseceiling")).toMatchObject({ measuredQuantity: null, quantity: "840" });
    expect(byName("master-bedroom", "Hydraulic COT")?.amount.minor).toBe(0n);
  });
});

describe("line kinds", () => {
  it("measured: width times height unless told which measurements multiply", () => {
    expect(one({ width: "10", height: "2.5", depth: "2", rate: "1350" })).toMatchObject({
      measuredQuantity: "25",
      quantity: "25",
      amount: "33750.00",
    });
    expect(one({ width: "10", height: "2.5", depth: "2", rate: "100", measure: "W*D" }).quantity).toBe("20");
    expect(one({ width: "10", height: "2.5", depth: "2", rate: "100", measure: "H*D" }).quantity).toBe("5");
    expect(one({ width: "10", height: "2.5", depth: "2", rate: "100", measure: "W*H*D" }).quantity).toBe(
      "50",
    );
    expect(one({ width: " 10 ", height: "2.5", rate: " 100 " }).amount).toBe("2500.00");
    // Metres typed, square metres priced.
    expect(
      one({ width: "3", height: "2.5", rate: "450" }, { lengthUnit: "m", areaUnit: "sqm" }),
    ).toMatchObject({
      quantity: "7.5",
      amount: "3375.00",
    });
    // Feet typed, square metres priced: the same wall, the other system.
    expect(one({ width: "26", height: "2.75", rate: "100" }, { areaUnit: "sqm" }).quantity).toBe("6.64");
    expect(
      one({ width: "26", height: "2.75", rate: "100" }, { areaUnit: "sqm", quantityPrecision: 3 }).quantity,
    ).toBe("6.643");
  });

  it("count, running length and lump sum", () => {
    expect(one({ kind: "count", quantity: "7", rate: "1135.50" })).toMatchObject({
      quantity: "7",
      measuredQuantity: null,
      amount: "7948.50",
    });
    expect(one({ kind: "running_length", width: "12.5", rate: "320" })).toMatchObject({
      measuredQuantity: "12.5",
      quantity: "12.5",
      amount: "4000.00",
    });
    expect(one({ kind: "running_length", width: "12.5", quantity: "13", rate: "320" })).toMatchObject({
      measuredQuantity: "12.5",
      quantity: "13",
      amount: "4160.00",
    });
    // Inches typed, feet priced.
    expect(one({ kind: "running_length", width: "30", rate: "100" }, { lengthUnit: "in" }).quantity).toBe(
      "2.5",
    );
    expect(one({ kind: "running_length", quantity: "8", rate: "100" }).measuredQuantity).toBeNull();
    expect(one({ kind: "lump_sum", amount: "42500" })).toMatchObject({
      quantity: null,
      rate: null,
      amount: "42500.00",
    });
    expect(one({ kind: "lump_sum", amount: "9000", quantity: "2", rate: "4500" })).toMatchObject({
      quantity: "2",
      amount: "9000.00",
    });
  });

  it("formula: an amount worked out from the line's own values", () => {
    expect(
      one({
        kind: "formula",
        width: "10",
        height: "7",
        depth: "2",
        rate: "1500",
        formula: "(W*H + 2*H*D) * rate",
      }),
    ).toMatchObject({ amount: "147000.00" });
    expect(one({ kind: "formula", quantity: "3", rate: "100", formula: "qty * rate / 3" }).amount).toBe(
      "100.00",
    );
    expect(one({ kind: "formula", formula: "100 / 3" }).amount).toBe("33.33");
    expect(one({ kind: "formula", formula: "100 / 3" }, { currency: "JPY" }).amount).toBe("33");
    expect(one({ kind: "formula", formula: "100 / 3" }, { currency: "KWD" }).amount).toBe("33.333");
  });

  it("rounds each amount to the currency's own minor unit", () => {
    expect(one({ width: "1", height: "1", rate: "0.005" }).amount).toBe("0.01");
    expect(one({ kind: "count", quantity: "3", rate: "33.335" }).amount).toBe("100.02"); // the rate is 33.34
    expect(one({ kind: "count", quantity: "1.5", rate: "101" }, { currency: "JPY" }).amount).toBe("152");
  });
});

describe("what cannot be worked out is refused, naming the line", () => {
  const fails = (over: Partial<LineInput>, code: string): void => {
    let caught: unknown;
    try {
      computeQuote(quote([line(over)]));
    } catch (err) {
      caught = err;
    }
    expect(caught, JSON.stringify(over)).toBeInstanceOf(CalcError);
    expect(caught).toMatchObject({ code, lineId: "l1" });
  };

  it("reports what is missing or wrong", () => {
    fails({ rate: "100" }, "missing_measurements");
    fails({ width: "10", rate: "100" }, "missing_measurements");
    fails({ width: "10", height: "2", measure: "W*H*D", rate: "100" }, "missing_measurements");
    fails({ kind: "running_length", rate: "100" }, "missing_measurements");
    fails({ width: "10", height: "2" }, "missing_rate");
    fails({ width: "10", height: "2", rate: "  " }, "missing_rate");
    fails({ kind: "count", rate: "100" }, "missing_quantity");
    fails({ kind: "count", quantity: "2" }, "missing_rate");
    fails({ kind: "lump_sum" }, "missing_amount");
    fails({ kind: "formula" }, "missing_formula");
    fails({ kind: "formula", formula: "W +" }, "invalid_formula");
    fails({ kind: "formula", formula: "0 - 5" }, "negative_number");
    fails({ width: "ten", height: "2", rate: "100" }, "invalid_number");
    fails({ width: "10", height: "2", rate: "1,350" }, "invalid_number");
    fails({ width: "-10", height: "2", rate: "100" }, "negative_number");
    fails({ kind: "lump_sum", amount: "-1" }, "negative_number");
    fails({ kind: "count", quantity: "-1", rate: "5" }, "negative_number");
  });

  it("refuses two lines with one id, a bad currency and a bad precision", () => {
    expect(() =>
      computeQuote(quote([line({ kind: "lump_sum", amount: "1" }), line({ kind: "lump_sum", amount: "2" })])),
    ).toThrow(/Two lines have the id "l1"/);
    expect(() => computeQuote(quote([], { currency: "rupees" }))).toThrow(/currency/i);
    expect(() => computeQuote(quote([], { quantityPrecision: 9 }))).toThrow(/precision/i);
  });
});

describe("totals", () => {
  it("adds sections up, and an empty quote is zero", () => {
    const result = computeQuote({
      currency: "AED",
      lengthUnit: "m",
      areaUnit: "sqm",
      sections: [
        { id: "a", title: "A", lines: [line({ id: "1", kind: "lump_sum", amount: "100.25" })] },
        { id: "b", title: "B", lines: [] },
        { id: "c", title: "C", lines: [line({ id: "2", kind: "count", quantity: "2", rate: "50.10" })] },
      ],
    });
    expect(result.sections.map((s) => moneyToFixed(s.subtotal))).toEqual(["100.25", "0.00", "100.20"]);
    expect(moneyToFixed(result.total)).toBe("200.45");
    expect(moneyToFixed(result.rounded)).toBe("200.45"); // no rounding unless asked for
    expect(result.roundingDifference.minor).toBe(0n);
    const empty = computeQuote({ currency: "INR", lengthUnit: "ft", areaUnit: "sqft", sections: [] });
    expect([empty.total.minor, empty.rounded.minor, empty.sections.length]).toEqual([0n, 0n, 0]);
  });
});
