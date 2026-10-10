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

  it("splits the rounded total 60 / 30 / 10, and carries no tax (the estimate says GST is extra)", () => {
    expect(Object.fromEntries(result.schedule.map((m) => [m.id, moneyToFixed(m.amount)]))).toEqual(
      BLACKER_216_4_EXPECTED.schedule,
    );
    expect(result.tax).toBeNull();
    expect(moneyToFixed(result.payable)).toBe(BLACKER_216_4_EXPECTED.grandTotal);
    expect(moneyToFixed(result.payableRounded)).toBe(BLACKER_216_4_EXPECTED.rounded);
    expect([moneyToFixed(result.gross), moneyToFixed(result.discount), result.discountPercent]).toEqual([
      BLACKER_216_4_EXPECTED.grandTotal,
      "0.00",
      "0",
    ]);
  });

  it("adds 18% GST as central and state tax when asked to, on the same figures", () => {
    const taxed = computeQuote({
      ...BLACKER_216_4,
      tax: {
        regime: "in-gst",
        pricesIncludeTax: false,
        defaultRate: "18",
        supplierState: "TN",
        placeOfSupply: "TN",
      },
    });
    expect(moneyToFixed(taxed.total)).toBe("1803362.50");
    expect(moneyToFixed(taxed.rounded)).toBe("1803363.00"); // the pair printed on the estimate is unchanged
    expect(
      taxed.tax?.groups.map((g) => g.components.map((c) => [c.name, c.rate, moneyToFixed(c.amount)])),
    ).toEqual([
      [
        ["CGST", "9", "162302.63"],
        ["SGST", "9", "162302.62"],
      ],
    ]);
    expect(moneyToFixed(taxed.payable)).toBe("2127967.75");
    expect(moneyToFixed(taxed.payableRounded)).toBe("2127968.00");
    expect(moneyToFixed(taxed.payableRoundingDifference)).toBe("0.25");
    expect(taxed.schedule.map((m) => moneyToFixed(m.amount))).toEqual([
      "1276780.80",
      "638390.40",
      "212796.80",
    ]);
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

  it("measurements stored in millimetres give the same areas, and formulas still read in feet", () => {
    // 26 ft and 2.75 ft as the database holds them.
    const stored = { lengthUnit: "mm", areaUnit: "sqft" } as const;
    expect(one({ width: "7924.800", height: "838.200", rate: "950" }, stored)).toMatchObject({
      quantity: "71.5",
      amount: "67925.00",
    });
    expect(one({ kind: "running_length", width: "3810.000", rate: "320" }, stored).quantity).toBe("12.5");
    const formula = {
      kind: "formula",
      width: "3048.000",
      height: "2133.600",
      depth: "609.600",
      rate: "1500",
    } as const;
    // W = 10 ft, H = 7 ft, D = 2 ft
    expect(
      one({ ...formula, formula: "(W*H + 2*H*D) * rate" }, { ...stored, formulaLengthUnit: "ft" }).amount,
    ).toBe("147000.00");
    // Without it, W, H and D are what is stored: millimetres.
    expect(one({ ...formula, formula: "W + H + D" }, stored).amount).toBe("5791.20");
    expect(one({ ...formula, formula: "W + H + D" }, { ...stored, formulaLengthUnit: "m" }).amount).toBe(
      "5.79",
    );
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

  it("a draft carries a line that is not complete yet at nothing, and says what it lacks", () => {
    const draft = (lines: LineInput[], over: Partial<QuoteInput> = {}) =>
      computeQuote(quote(lines, { incomplete: "blank", ...over }));
    const lacks = (over: Partial<LineInput>) => draft([line(over)]).sections[0]?.lines[0]?.missing;
    expect(lacks({ rate: "100" })).toBe("measurements");
    expect(lacks({ kind: "running_length", rate: "100" })).toBe("measurements");
    expect(lacks({ width: "10", height: "2" })).toBe("rate");
    expect(lacks({ kind: "count", rate: "100" })).toBe("quantity");
    expect(lacks({ kind: "count", quantity: "2" })).toBe("rate");
    expect(lacks({ kind: "lump_sum" })).toBe("amount");
    expect(lacks({ kind: "formula" })).toBe("formula");
    expect(lacks({ width: "10", height: "2", rate: "100" })).toBeNull();

    // The rest of the quote is worked out as usual; the unfinished line counts for nothing, its discount too.
    const result = draft(
      [
        line({ id: "done", width: "10", height: "2", rate: "100" }),
        line({ id: "open", description: "Wardrobe", discount: { kind: "amount", value: "500" } }),
      ],
      { tax: { regime: "ae-vat", pricesIncludeTax: false, defaultRate: "5" } },
    );
    const [done, open] = result.sections[0]?.lines ?? [];
    expect(done).toMatchObject({ missing: null, quantity: "20" });
    expect(open).toMatchObject({
      missing: "measurements",
      quantity: null,
      measuredQuantity: null,
      rate: null,
    });
    expect([open?.gross, open?.discount, open?.amount, open?.taxable].map((m) => m?.minor)).toEqual([
      0n,
      0n,
      0n,
      0n,
    ]);
    expect(moneyToFixed(result.total)).toBe("2000.00");
    expect(moneyToFixed(result.payable)).toBe("2100.00");

    // What is typed wrongly is refused in a draft too, and a finished quote refuses what is missing.
    expect(() => draft([line({ width: "ten", height: "2" })])).toThrow(CalcError);
    expect(() => draft([line({ width: "-1", height: "2", rate: "5" })])).toThrow(CalcError);
    expect(() => draft([line({ kind: "formula", formula: "W +" })])).toThrow(CalcError);
    expect(() => computeQuote(quote([line({ rate: "100" })], { incomplete: "refuse" }))).toThrow(CalcError);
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

describe("discounts", () => {
  const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
    currency: "INR",
    lengthUnit: "ft",
    areaUnit: "sqft",
    sections: [
      {
        id: "s1",
        title: "Kitchen",
        discount: { kind: "amount", value: "50" },
        lines: [
          line({
            id: "a",
            kind: "count",
            quantity: "1",
            rate: "1000",
            discount: { kind: "percent", value: "10" },
          }),
          line({ id: "b", kind: "lump_sum", amount: "100" }),
        ],
      },
    ],
    discount: { kind: "percent", value: "5" },
    ...over,
  });
  const fixed = (q: ReturnType<typeof computeQuote>) => ({
    lines: q.sections[0]?.lines.map((l) => [l.gross, l.discount, l.amount, l.taxable].map(moneyToFixed)),
    section: [q.sections[0]?.discount, q.sections[0]?.subtotal].map((m) => (m ? moneyToFixed(m) : "")),
    gross: moneyToFixed(q.gross),
    discount: moneyToFixed(q.discount),
    percent: q.discountPercent,
    total: moneyToFixed(q.total),
  });

  it("come off in order (line, section, quote) and are shared over the lines for tax", () => {
    expect(fixed(computeQuote(input()))).toEqual({
      // gross, own discount, quoted amount, taxable after the shares of 50.00 and of 47.50
      lines: [
        ["1000.00", "100.00", "900.00", "812.25"],
        ["100.00", "0.00", "100.00", "90.25"],
      ],
      section: ["50.00", "950.00"],
      gross: "1100.00",
      discount: "197.50",
      percent: "17.95",
      total: "902.50",
    });
  });

  it("are taken off before tax, and what is payable is rounded with the tax in it", () => {
    const q = computeQuote(
      input({
        tax: {
          regime: "in-gst",
          pricesIncludeTax: false,
          defaultRate: "18",
          supplierState: "TN",
          placeOfSupply: "TN",
        },
        rounding: { to: "unit" },
        schedule: [
          { id: "start", percent: "60" },
          { id: "end", percent: "40" },
        ],
      }),
    );
    expect([moneyToFixed(q.total), moneyToFixed(q.rounded), moneyToFixed(q.roundingDifference)]).toEqual([
      "902.50",
      "903.00",
      "0.50",
    ]);
    expect(moneyToFixed(q.tax?.taxable ?? q.total)).toBe("902.50");
    expect(q.tax?.groups[0]?.components.map((c) => moneyToFixed(c.amount))).toEqual(["81.23", "81.22"]);
    expect([
      moneyToFixed(q.payable),
      moneyToFixed(q.payableRounded),
      moneyToFixed(q.payableRoundingDifference),
    ]).toEqual(["1064.95", "1065.00", "0.05"]);
    expect(q.schedule.map((m) => moneyToFixed(m.amount))).toEqual(["639.00", "426.00"]);
    expect(q.sections[0]?.lines.map((l) => l.taxRate)).toEqual(["18", "18"]);
  });

  it("tax each line at its own code's rate", () => {
    const q = computeQuote({
      currency: "INR",
      lengthUnit: "ft",
      areaUnit: "sqft",
      sections: [
        {
          id: "s",
          title: "S",
          lines: [
            line({ id: "furniture", kind: "lump_sum", amount: "1000", taxCode: "9403" }),
            line({ id: "works", kind: "lump_sum", amount: "500", taxCode: "9954" }),
            line({ id: "other", kind: "lump_sum", amount: "100" }),
          ],
        },
      ],
      tax: {
        regime: "in-gst",
        pricesIncludeTax: false,
        defaultRate: "18",
        rates: { "9954": "12" },
        supplierState: "TN",
        placeOfSupply: "KA",
      },
    });
    expect(q.sections[0]?.lines.map((l) => l.taxRate)).toEqual(["18", "12", "18"]);
    expect(
      q.tax?.groups.map((g) => [g.rate, moneyToFixed(g.taxable), moneyToFixed(g.tax), g.components[0]?.name]),
    ).toEqual([
      ["12", "500.00", "60.00", "IGST"],
      ["18", "1100.00", "198.00", "IGST"],
    ]);
    expect(moneyToFixed(q.payable)).toBe("1858.00");
  });

  it("with prices that include tax, the total is what is payable and the tax is shown inside it", () => {
    const q = computeQuote(
      quote([line({ kind: "lump_sum", amount: "1050" })], {
        currency: "AED",
        tax: { regime: "ae-vat", pricesIncludeTax: true, defaultRate: "5" },
      }),
    );
    expect([moneyToFixed(q.total), moneyToFixed(q.payable)]).toEqual(["1050.00", "1050.00"]);
    expect([moneyToFixed(q.tax?.taxable ?? q.total), moneyToFixed(q.tax?.tax ?? q.total)]).toEqual([
      "1000.00",
      "50.00",
    ]);
  });

  it("a regime of none is no tax, and a quote of nothing has no discount percentage", () => {
    const q = computeQuote(quote([], { tax: { regime: "none", pricesIncludeTax: false, defaultRate: "0" } }));
    expect([q.tax, q.discountPercent, q.payable.minor]).toEqual([null, "0", 0n]);
    const free = computeQuote(
      quote([line({ kind: "lump_sum", amount: "0" })], { discount: { kind: "percent", value: "50" } }),
    );
    expect(free.sections[0]?.lines[0]?.taxable.minor).toBe(0n);
    const all = computeQuote(
      quote([line({ kind: "lump_sum", amount: "100" })], { discount: { kind: "percent", value: "100" } }),
    );
    expect([moneyToFixed(all.total), all.discountPercent]).toEqual(["0.00", "100"]);
  });

  it("are refused when they are not a sensible discount, saying where", () => {
    const fails = (over: Partial<QuoteInput>, code: string, where: string): void => {
      let caught: unknown;
      try {
        computeQuote(input(over));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(CalcError);
      expect(caught).toMatchObject({ code, lineId: where });
    };
    fails({ discount: { kind: "percent", value: "101" } }, "invalid_discount", "quote");
    fails({ discount: { kind: "percent", value: "-1" } }, "invalid_discount", "quote");
    fails({ discount: { kind: "amount", value: "five" } }, "invalid_discount", "quote");
    fails({ discount: { kind: "amount", value: "950.01" } }, "discount_too_large", "quote");
    fails({ schedule: [{ id: "a", percent: "90" }] }, "invalid_schedule", "quote");
    const section = (
      discount: QuoteInput["discount"],
      lineDiscount?: QuoteInput["discount"],
    ): Partial<QuoteInput> => ({
      discount: undefined as never,
      sections: [
        {
          id: "s1",
          title: "Kitchen",
          ...(discount ? { discount } : {}),
          lines: [
            line({
              id: "a",
              kind: "lump_sum",
              amount: "100",
              ...(lineDiscount ? { discount: lineDiscount } : {}),
            }),
          ],
        },
      ],
    });
    fails(section({ kind: "amount", value: "100.01" }), "discount_too_large", "s1");
    fails(section(undefined, { kind: "amount", value: "100.01" }), "discount_too_large", "a");
    fails(section(undefined, { kind: "percent", value: "abc" }), "invalid_discount", "a");
  });
});
