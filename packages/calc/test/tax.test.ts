import { describe, expect, it } from "vitest";
import { money, moneyFromDecimal, moneyToFixed } from "../src/money.js";
import { computeSchedule } from "../src/schedule.js";
import { computeTax, taxRateFor, type TaxContext } from "../src/tax.js";

const inr = (major: string) => moneyFromDecimal(major, "INR");
const gst = (over: Partial<TaxContext> = {}): TaxContext => ({
  regime: "in-gst",
  pricesIncludeTax: false,
  defaultRate: "18",
  supplierState: "TN",
  placeOfSupply: "TN",
  ...over,
});
const vat = (over: Partial<TaxContext> = {}): TaxContext => ({
  regime: "ae-vat",
  pricesIncludeTax: false,
  defaultRate: "5",
  ...over,
});
const show = (r: ReturnType<typeof computeTax>) =>
  r?.groups.map((g) => ({
    rate: g.rate,
    taxable: moneyToFixed(g.taxable),
    tax: moneyToFixed(g.tax),
    parts: g.components.map((c) => `${c.name} ${c.rate}% ${moneyToFixed(c.amount)}`),
  }));

describe("India GST", () => {
  it("splits into central and state tax inside one state", () => {
    // The reference total before tax, 18,03,362.50 at 18%.
    const r = computeTax(gst(), [{ amount: money(180336250n, "INR"), rate: "18" }], "INR");
    expect(show(r)).toEqual([
      {
        rate: "18",
        taxable: "1803362.50",
        tax: "324605.25",
        parts: ["CGST 9% 162302.63", "SGST 9% 162302.62"],
      },
    ]);
    expect(moneyToFixed(r?.tax ?? inr("0"))).toBe("324605.25");
    expect(r).toMatchObject({ regime: "in-gst", beta: false, pricesIncludeTax: false });
  });

  it("is one integrated tax when the client is in another state", () => {
    const r = computeTax(gst({ placeOfSupply: "KA" }), [{ amount: inr("1000"), rate: "18" }], "INR");
    expect(show(r)).toEqual([{ rate: "18", taxable: "1000.00", tax: "180.00", parts: ["IGST 18% 180.00"] }]);
    // State codes are compared as written, whatever the case or spaces.
    expect(
      computeTax(gst({ placeOfSupply: " tn " }), [{ amount: inr("1000"), rate: "18" }], "INR")?.groups[0]
        ?.components,
    ).toHaveLength(2);
  });

  it("totals each rate once, lowest rate first, whatever order the lines come in", () => {
    const r = computeTax(
      gst(),
      [
        { amount: inr("100.01"), rate: "18" },
        { amount: inr("200"), rate: "5" },
        { amount: inr("100.01"), rate: "18.0" },
        { amount: inr("50"), rate: "0" },
      ],
      "INR",
    );
    expect(show(r)).toEqual([
      { rate: "0", taxable: "50.00", tax: "0.00", parts: ["CGST 0% 0.00", "SGST 0% 0.00"] },
      { rate: "5", taxable: "200.00", tax: "10.00", parts: ["CGST 2.5% 5.00", "SGST 2.5% 5.00"] },
      // 200.02 x 18% = 36.0036, once, not 18.0018 twice
      { rate: "18", taxable: "200.02", tax: "36.00", parts: ["CGST 9% 18.00", "SGST 9% 18.00"] },
    ]);
    expect(moneyToFixed(r?.taxable ?? inr("0"))).toBe("450.02");
  });

  it("takes the tax out of prices that already include it, and the parts add back up", () => {
    const r = computeTax(gst({ pricesIncludeTax: true }), [{ amount: inr("1180"), rate: "18" }], "INR");
    expect(show(r)).toEqual([
      { rate: "18", taxable: "1000.00", tax: "180.00", parts: ["CGST 9% 90.00", "SGST 9% 90.00"] },
    ]);
    const odd = computeTax(gst({ pricesIncludeTax: true }), [{ amount: inr("999.99"), rate: "18" }], "INR");
    const g = odd?.groups[0];
    expect((g?.taxable.minor ?? 0n) + (g?.tax.minor ?? 0n)).toBe(99999n);
    expect(g?.components.reduce((s, c) => s + c.amount.minor, 0n)).toBe(g?.tax.minor);
  });

  it("needs both states, and charges nothing for an unregistered supplier", () => {
    expect(() => computeTax(gst({ placeOfSupply: " " }), [], "INR")).toThrow(/place of supply/);
    expect(() =>
      computeTax({ regime: "in-gst", pricesIncludeTax: false, defaultRate: "18" }, [], "INR"),
    ).toThrow(/state/);
    const r = computeTax(gst({ registered: false }), [{ amount: inr("1000"), rate: "18" }], "INR");
    expect(show(r)).toEqual([
      { rate: "18", taxable: "1000.00", tax: "0.00", parts: ["CGST 9% 0.00", "SGST 9% 0.00"] },
    ]);
  });
});

describe("VAT and the other regimes", () => {
  it("adds 5% in the UAE", () => {
    const r = computeTax(vat(), [{ amount: money(8375431n, "AED"), rate: "5" }], "AED");
    expect(show(r)).toEqual([{ rate: "5", taxable: "83754.31", tax: "4187.72", parts: ["VAT 5% 4187.72"] }]);
    expect(r?.beta).toBe(false);
  });

  it("handles three-decimal and no-decimal currencies", () => {
    expect(
      show(computeTax(vat({ defaultRate: "10" }), [{ amount: money(1235n, "BHD"), rate: "10" }], "BHD")),
    ).toEqual([{ rate: "10", taxable: "1.235", tax: "0.124", parts: ["VAT 10% 0.124"] }]);
    expect(
      show(computeTax(vat({ defaultRate: "10" }), [{ amount: money(1235n, "JPY"), rate: "10" }], "JPY")),
    ).toEqual([{ rate: "10", taxable: "1235", tax: "124", parts: ["VAT 10% 124"] }]);
  });

  it("marks the regimes without fixtures as beta, and shows a reverse charge without charging it", () => {
    const uk = computeTax(
      { regime: "gb-vat", pricesIncludeTax: true, defaultRate: "20" },
      [{ amount: money(12000n, "GBP"), rate: "20" }],
      "GBP",
    );
    expect(uk?.beta).toBe(true);
    expect(show(uk)).toEqual([{ rate: "20", taxable: "100.00", tax: "20.00", parts: ["VAT 20% 20.00"] }]);
    const eu = computeTax(
      { regime: "eu-vat", pricesIncludeTax: false, defaultRate: "21", reverseCharge: true },
      [{ amount: money(10000n, "EUR"), rate: "21" }],
      "EUR",
    );
    expect(show(eu)).toEqual([{ rate: "21", taxable: "100.00", tax: "0.00", parts: ["VAT 21% 0.00"] }]);
    const us = computeTax(
      { regime: "us-sales-tax", pricesIncludeTax: false, defaultRate: "8.875" },
      [{ amount: money(10000n, "USD"), rate: "8.875" }],
      "USD",
    );
    expect(show(us)).toEqual([
      { rate: "8.875", taxable: "100.00", tax: "8.88", parts: ["SALES_TAX 8.875% 8.88"] },
    ]);
    expect(
      computeTax({ regime: "sa-vat", pricesIncludeTax: false, defaultRate: "15" }, [], "SAR"),
    ).toMatchObject({ beta: true, groups: [] });
  });

  it("carries no tax at all when the regime is none", () => {
    expect(
      computeTax(
        { regime: "none", pricesIncludeTax: false, defaultRate: "0" },
        [{ amount: inr("1"), rate: "0" }],
        "INR",
      ),
    ).toBeNull();
  });

  it("finds a line's rate by its tax code, else the default, and refuses a rate that is not a percentage", () => {
    const context = gst({ rates: { "9403": "18", "9954": "12" } });
    expect(taxRateFor(context, "9954")).toBe("12");
    expect(taxRateFor(context, "0000")).toBe("18");
    expect(taxRateFor(context, null)).toBe("18");
    expect(taxRateFor(context, undefined)).toBe("18");
    expect(() => taxRateFor(gst({ defaultRate: "118" }), null)).toThrow(/tax rate/i);
    expect(() => taxRateFor(gst({ defaultRate: "-1" }), null)).toThrow(/tax rate/i);
    expect(() => computeTax(gst(), [{ amount: inr("1"), rate: "abc" }], "INR")).toThrow();
  });
});

describe("payment schedules", () => {
  const total = money(180336300n, "INR"); // 18,03,363.00

  it("shares the reference total 60 / 30 / 10", () => {
    const parts = computeSchedule(total, [
      { id: "advance", percent: "60" },
      { id: "dispatch", percent: "30" },
      { id: "completion", percent: "10" },
    ]);
    expect(parts.map((p) => [p.id, p.percent, moneyToFixed(p.amount)])).toEqual([
      ["advance", "60", "1082017.80"],
      ["dispatch", "30", "541008.90"],
      ["completion", "10", "180336.30"],
    ]);
  });

  it("always adds up to the total, with fractions of a percent too", () => {
    for (const percents of [
      ["33.3333", "33.3333", "33.3334"],
      ["50", "25", "12.5", "12.5"],
      ["100"],
      ["0", "100"],
    ]) {
      const parts = computeSchedule(
        money(100001n, "INR"),
        percents.map((percent, i) => ({ id: String(i), percent })),
      );
      expect(parts.reduce((s, p) => s + p.amount.minor, 0n)).toBe(100001n);
    }
    expect(computeSchedule(total, [])).toEqual([]);
  });

  it("refuses percentages that do not make 100, or two milestones with one id", () => {
    expect(() =>
      computeSchedule(total, [
        { id: "a", percent: "60" },
        { id: "b", percent: "30" },
      ]),
    ).toThrow(/add up to 90%/);
    expect(() =>
      computeSchedule(total, [
        { id: "a", percent: "60" },
        { id: "b", percent: "50" },
      ]),
    ).toThrow(/110%/);
    expect(() =>
      computeSchedule(total, [
        { id: "a", percent: "150" },
        { id: "b", percent: "-50" },
      ]),
    ).toThrow(/negative/);
    expect(() =>
      computeSchedule(total, [
        { id: "a", percent: "50" },
        { id: "a", percent: "50" },
      ]),
    ).toThrow(/same id/);
  });
});
