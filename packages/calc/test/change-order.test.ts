import { describe, expect, it } from "vitest";
import {
  BALANCE_PART,
  CalcError,
  changeOrderValue,
  computeQuote,
  contractValue,
  creditFor,
  InvoiceError,
  money,
  moneyToFixed,
  openShares,
  splitValue,
  sumAmounts,
  type InvoiceAmounts,
  type QuoteInput,
} from "../src/index.js";
import { BLACKER_216_4, UAE_216_4 } from "./fixtures/blacker-216-4.js";

const GST = {
  regime: "in-gst",
  pricesIncludeTax: false,
  defaultRate: "18",
  supplierState: "TN",
  placeOfSupply: "TN",
} as const;
const blacker = (over: Partial<QuoteInput> = {}) =>
  contractValue(computeQuote({ ...BLACKER_216_4, tax: GST, ...over }));
const SCHEDULE = [
  { id: "advance", weight: "60" },
  { id: "dispatch", weight: "30" },
  { id: "completion", weight: "10" },
];
/** An amount's figures in major units with the currency's decimals, for reading. */
const read = (a: InvoiceAmounts) => ({
  taxable: moneyToFixed(a.taxable),
  taxes: a.groups.flatMap((g) => g.components.map((c) => `${c.name} ${moneyToFixed(c.amount)}`)),
  rounding: moneyToFixed(a.rounding),
  total: moneyToFixed(a.total),
});
const totals = (shares: readonly (InvoiceAmounts & { id: string })[]) =>
  shares.map((s) => [s.id, moneyToFixed(s.total)]);

describe("what a change order does to a contract's value", () => {
  it("adds work with the contract's tax on it", () => {
    const swing = changeOrderValue({
      currency: "INR",
      tax: GST,
      added: [{ id: "0", amount: "10000" }],
      removed: [],
    });
    expect(read(swing)).toEqual({
      taxable: "10000.00",
      taxes: ["CGST 900.00", "SGST 900.00"],
      rounding: "0.00",
      total: "11800.00",
    });
    // The contract with the change is worth what a quote with the same line would be, figure by figure.
    const bigger = blacker({
      rounding: { to: "none" },
      sections: [
        ...BLACKER_216_4.sections,
        {
          id: "extra",
          title: "Extra",
          lines: [{ id: "swing", description: "Swing", kind: "lump_sum", amount: "10000" }],
        },
      ],
    });
    expect(read(sumAmounts("INR", [blacker({ rounding: { to: "none" } }), swing]))).toEqual(read(bigger));
  });

  it("takes work off as the same figures below nothing, and nets what is added against it", () => {
    const loft = changeOrderValue({
      currency: "INR",
      tax: GST,
      added: [],
      removed: [{ id: "0", amount: "2500.50" }],
    });
    expect(read(loft)).toEqual({
      taxable: "-2500.50",
      // 18% of 2,500.50 is 450.09, which the engine halves as it does on a quote: 225.05 and 225.04.
      taxes: ["CGST -225.05", "SGST -225.04"],
      rounding: "0.00",
      total: "-2950.59",
    });
    const swap = changeOrderValue({
      currency: "INR",
      tax: GST,
      added: [
        { id: "0", amount: "10000" },
        { id: "1", amount: "500" },
      ],
      removed: [{ id: "2", amount: "2500.50" }],
    });
    expect(read(swap)).toEqual({
      taxable: "7999.50",
      // What is added (945.00 and 945.00 of tax) less what is taken off (225.05 and 225.04), each figure on its own.
      taxes: ["CGST 719.95", "SGST 719.96"],
      rounding: "0.00",
      total: "9439.41",
    });
    // A like-for-like swap changes nothing.
    const even = changeOrderValue({
      currency: "INR",
      tax: GST,
      added: [{ id: "0", amount: "700" }],
      removed: [{ id: "1", amount: "700" }],
    });
    expect(even.total.minor).toBe(0n);
    expect(even.tax.minor).toBe(0n);
  });

  it("follows the contract's tax: none, inside the price, VAT, and a rate of a line's own", () => {
    const plain = changeOrderValue({ currency: "INR", added: [{ id: "0", amount: "10000" }], removed: [] });
    expect(read(plain)).toEqual({ taxable: "10000.00", taxes: [], rounding: "0.00", total: "10000.00" });

    const inside = changeOrderValue({
      currency: "INR",
      tax: { ...GST, pricesIncludeTax: true },
      added: [{ id: "0", amount: "11800" }],
      removed: [],
    });
    expect(read(inside)).toEqual({
      taxable: "10000.00",
      taxes: ["CGST 900.00", "SGST 900.00"],
      rounding: "0.00",
      total: "11800.00",
    });

    if (!UAE_216_4.tax) throw new Error("the UAE fixture has tax");
    const vat = changeOrderValue({
      currency: "AED",
      tax: UAE_216_4.tax,
      added: [{ id: "0", amount: "1000" }],
      removed: [],
    });
    expect(read(vat)).toEqual({
      taxable: "1000.00",
      taxes: ["VAT 50.00"],
      rounding: "0.00",
      total: "1050.00",
    });

    const mixed = changeOrderValue({
      currency: "INR",
      tax: { ...GST, rates: { "9954": "12" } },
      added: [
        { id: "0", amount: "1000" },
        { id: "1", amount: "1000", taxCode: "9954" },
      ],
      removed: [],
    });
    expect(moneyToFixed(mixed.total)).toBe("2300.00"); // 1,180.00 at 18% and 1,120.00 at 12%
    expect(mixed.groups.map((g) => g.rate).sort()).toEqual(["12", "18"]);
  });

  it("refuses what is not an amount, and says which line", () => {
    const bad = () =>
      changeOrderValue({
        currency: "INR",
        tax: GST,
        added: [
          { id: "0", amount: "100" },
          { id: "1", amount: "a lot" },
        ],
        removed: [],
      });
    expect(bad).toThrow(CalcError);
    try {
      bad();
    } catch (err) {
      expect((err as CalcError).lineId).toBe("1");
    }
  });

  it("is nothing without lines", () => {
    const none = changeOrderValue({ currency: "INR", tax: GST, added: [], removed: [] });
    expect(none.total.minor).toBe(0n);
    expect(none.groups).toEqual([]);
  });
});

describe("what is still to be invoiced", () => {
  const value = blacker();
  const [advance, dispatch, completion] = splitValue(value, SCHEDULE);
  if (!advance || !dispatch || !completion) throw new Error("no shares");
  const swing = changeOrderValue({
    currency: "INR",
    tax: GST,
    added: [{ id: "0", amount: "10000" }],
    removed: [],
  });

  it("is each part's planned share while nothing has changed", () => {
    const all = openShares(value, SCHEDULE, []);
    expect(all.asPlanned).toBe(true);
    expect(totals(all.shares)).toEqual([
      ["advance", "1276780.80"],
      ["dispatch", "638390.40"],
      ["completion", "212796.80"],
    ]);
    const later = openShares(value, SCHEDULE, [{ id: "advance", amounts: advance }]);
    expect(later.asPlanned).toBe(true);
    expect(later.shares).toEqual([dispatch, completion]);
    // An invoice that was taken back in full leaves its part free again, for its planned share.
    const freed = openShares(value, SCHEDULE, [{ id: "advance", amounts: advance }]);
    expect(freed.shares.map((s) => s.id)).toEqual(["dispatch", "completion"]);
    expect(
      openShares(value, SCHEDULE, [
        { id: "advance", amounts: advance },
        { id: "dispatch", amounts: dispatch },
        { id: "completion", amounts: completion },
      ]),
    ).toEqual({ asPlanned: true, shares: [] });
  });

  it("follows a change order: the rest of the new value is shared over the parts that are left", () => {
    const bigger = sumAmounts("INR", [value, swing]);
    expect(moneyToFixed(bigger.total)).toBe("2139768.00");
    const after = openShares(bigger, SCHEDULE, [{ id: "advance", amounts: advance }]);
    expect(after.asPlanned).toBe(false);
    // 21,39,768.00 less the 12,76,780.80 already invoiced, at 30 to 10.
    expect(totals(after.shares)).toEqual([
      ["dispatch", "647240.40"],
      ["completion", "215746.80"],
    ]);
    // Everything invoiced, old and new, is the new value, figure by figure.
    expect(read(sumAmounts("INR", [advance, ...after.shares]))).toEqual(read(bigger));
    // Before anything is invoiced, the whole new value is shared as a schedule would share it.
    expect(openShares(bigger, SCHEDULE, [])).toEqual({
      asPlanned: true,
      shares: splitValue(bigger, SCHEDULE),
    });
  });

  it("follows a credit note that took an invoice back in part: that part is still to be invoiced", () => {
    const back = creditFor(advance, money(10000000n, "INR")); // 1,00,000.00 of the advance is taken back
    const net = sumAmounts("INR", [advance, back]);
    const after = openShares(value, SCHEDULE, [{ id: "advance", amounts: net }]);
    expect(after.asPlanned).toBe(false);
    expect(totals(after.shares)).toEqual([
      ["dispatch", "713390.40"], // 6,38,390.40 and three quarters of the 1,00,000.00
      ["completion", "237796.80"],
    ]);
    expect(read(sumAmounts("INR", [net, ...after.shares]))).toEqual(read(value));
  });

  it("makes a part of its own for what is left when the schedule has no part to take it", () => {
    const bigger = sumAmounts("INR", [value, swing]);
    const everything = [
      { id: "advance", amounts: advance },
      { id: "dispatch", amounts: dispatch },
      { id: "completion", amounts: completion },
    ];
    const after = openShares(bigger, SCHEDULE, everything);
    expect(after.asPlanned).toBe(false);
    expect(totals(after.shares)).toEqual([[BALANCE_PART, "11800.00"]]);
    expect(read(after.shares[0] as InvoiceAmounts)).toMatchObject({
      taxable: "10000.00",
      taxes: ["CGST 900.00", "SGST 900.00"],
    });
    // Once that is invoiced too, nothing is left.
    expect(
      openShares(bigger, SCHEDULE, [...everything, { id: BALANCE_PART, amounts: swing }]).shares,
    ).toEqual([]);
    // A part that weighs nothing stays at nothing; what is left is a part of its own.
    const withFree = [
      ...SCHEDULE.slice(0, 2),
      { id: "completion", weight: "10" },
      { id: "snag", weight: "0" },
    ];
    const odd = openShares(bigger, withFree, everything);
    expect(totals(odd.shares)).toEqual([
      ["snag", "0.00"],
      [BALANCE_PART, "11800.00"],
    ]);
  });

  it("refuses a value below what has been invoiced: that takes a credit note first", () => {
    const loft = changeOrderValue({
      currency: "INR",
      tax: GST,
      added: [],
      removed: [{ id: "0", amount: "1500000" }],
    });
    const smaller = sumAmounts("INR", [value, loft]);
    expect(() => openShares(smaller, SCHEDULE, [{ id: "advance", amounts: advance }])).toThrow(InvoiceError);
    // With enough of the advance taken back, it fits: the rest is what is left of the smaller value.
    const net = sumAmounts("INR", [advance, creditFor(advance)]);
    const after = openShares(smaller, SCHEDULE, [{ id: "advance", amounts: net }]);
    expect(read(sumAmounts("INR", [net, ...after.shares]))).toEqual(read(smaller));
    // Taken off before anything was invoiced: every part is simply smaller.
    const early = openShares(smaller, SCHEDULE, []);
    expect(read(sumAmounts("INR", early.shares))).toEqual(read(smaller));
  });
});
