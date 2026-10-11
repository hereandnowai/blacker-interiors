import { describe, expect, it } from "vitest";
import { indicativeBudget, type IndicativeRates, type IndicativeSpread } from "../src/indicative.js";

/** A room of whole feet, in square micrometres (a foot is 304,800 micrometres). */
const sqft = (width: number, length: number): bigint => BigInt(width) * 304_800n * BigInt(length) * 304_800n;
const RATES: IndicativeRates = {
  currency: "INR",
  areaUnit: "sqft",
  byRoomType: { bedroom: "1500", kitchen: "2400.50", living: "1200", balcony: "0", pooja: "" },
};
const SPREAD: IndicativeSpread = { belowPercent: "10", abovePercent: "15", roundTo: "1000" };
const rupees = (line: { from: { minor: bigint }; to: { minor: bigint } }) => [
  Number(line.from.minor) / 100,
  Number(line.to.minor) / 100,
];

describe("the budget range of an indicative deck", () => {
  it("is area times the firm's rate, from 10% below to 15% above, rounded outwards", () => {
    const budget = indicativeBudget(
      [
        { key: "r1", type: "bedroom", areaUm2: sqft(10, 12) },
        { key: "r2", type: "kitchen", areaUm2: sqft(9, 10) },
      ],
      RATES,
      SPREAD,
    );
    // Bedroom: 120 sq.ft x 1,500 = 1,80,000; 1,62,000 to 2,07,000.
    expect(rupees(budget.lines[0] ?? { from: { minor: 0n }, to: { minor: 0n } })).toEqual([162_000, 207_000]);
    // Kitchen: 90 sq.ft x 2,400.50 = 2,16,045; 1,94,440.50 down to 1,94,000 and 2,48,451.75 up to 2,49,000.
    expect(rupees(budget.lines[1] ?? { from: { minor: 0n }, to: { minor: 0n } })).toEqual([194_000, 249_000]);
    // The total is the lines added up: what a person adds up on the page is what the page says.
    expect(rupees(budget.total)).toEqual([356_000, 456_000]);
    expect(budget.total.from.currency).toBe("INR");
    expect(budget.unpriced).toEqual([]);
  });

  it("names a room it has no rate for instead of pricing it at nothing", () => {
    const budget = indicativeBudget(
      [
        { key: "r1", type: "living", areaUm2: sqft(11, 14) },
        { key: "r2", type: "balcony", areaUm2: sqft(10, 4) },
        { key: "r3", type: "pooja", areaUm2: sqft(4, 4) },
        { key: "r4", type: "garage", areaUm2: sqft(10, 18) },
        { key: "r5", type: "bedroom", areaUm2: 0n },
      ],
      RATES,
      SPREAD,
    );
    expect(budget.lines.map((l) => l.key)).toEqual(["r1"]);
    expect(budget.unpriced).toEqual(["r2", "r3", "r4", "r5"]);
    // Nothing priced at all: a range of nothing, and every room named.
    const none = indicativeBudget([{ key: "r1", type: "garage", areaUm2: sqft(10, 18) }], RATES, SPREAD);
    expect(none.total).toEqual({ from: { minor: 0n, currency: "INR" }, to: { minor: 0n, currency: "INR" } });
    expect(none.unpriced).toEqual(["r1"]);
  });

  it("works in square metres and other currencies, exactly", () => {
    // 3.2 m by 4 m is 12.8 sq.m; at AED 950 a square metre that is 12,160; 5% below and above, to the 100.
    const budget = indicativeBudget(
      [{ key: "r1", type: "bedroom", areaUm2: 3_200_000n * 4_000_000n }],
      { currency: "AED", areaUnit: "sqm", byRoomType: { bedroom: "950" } },
      { belowPercent: "5", abovePercent: "5", roundTo: "100" },
    );
    expect(budget.total).toEqual({
      from: { minor: 1_150_000n, currency: "AED" }, // 11,552 down to 11,500
      to: { minor: 1_280_000n, currency: "AED" }, // 12,768 up to 12,800
    });
    // A currency without decimals, and no rounding step: the low end is cut, the high end is raised, to the unit.
    const yen = indicativeBudget(
      [{ key: "r1", type: "bedroom", areaUm2: 1_000_000n * 1_000_000n }],
      { currency: "JPY", areaUnit: "sqm", byRoomType: { bedroom: "33333" } },
      { belowPercent: "10", abovePercent: "15", roundTo: "0" },
    );
    expect(yen.total).toEqual({
      from: { minor: 29_999n, currency: "JPY" },
      to: { minor: 38_333n, currency: "JPY" },
    });
  });

  it("gives one figure only when the firm asked for no spread, and an amount on the step stays where it is", () => {
    const flat = indicativeBudget([{ key: "r1", type: "bedroom", areaUm2: sqft(10, 10) }], RATES, {
      belowPercent: "0",
      abovePercent: "0",
      roundTo: "1000",
    });
    expect(rupees(flat.total)).toEqual([150_000, 150_000]);
  });

  it("refuses rates and spreads that cannot be meant", () => {
    const room = [{ key: "r1", type: "bedroom", areaUm2: sqft(10, 10) }];
    expect(() => indicativeBudget(room, RATES, { ...SPREAD, belowPercent: "-1" })).toThrow(/below/);
    expect(() => indicativeBudget(room, RATES, { ...SPREAD, belowPercent: "101" })).toThrow(/below/);
    expect(() => indicativeBudget(room, RATES, { ...SPREAD, abovePercent: "-5" })).toThrow(/above/);
    expect(() => indicativeBudget(room, RATES, { ...SPREAD, roundTo: "-10" })).toThrow(/Rounding/);
    expect(() => indicativeBudget(room, { ...RATES, byRoomType: { bedroom: "-100" } }, SPREAD)).toThrow(
      /rate/,
    );
    expect(() => indicativeBudget([{ key: "r1", type: "bedroom", areaUm2: -1n }], RATES, SPREAD)).toThrow(
      /area/,
    );
    expect(() => indicativeBudget(room, { ...RATES, currency: "rupees" }, SPREAD)).toThrow(/currency/);
  });
});
