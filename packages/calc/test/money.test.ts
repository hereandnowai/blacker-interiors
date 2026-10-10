import { describe, expect, it } from "vitest";
import { dec } from "../src/decimal.js";
import {
  addMoney,
  allocate,
  compareMoney,
  currencyExponent,
  money,
  moneyFromDecimal,
  moneyToDecimal,
  moneyToFixed,
  mulMoney,
  roundMoney,
  subMoney,
  sumMoney,
} from "../src/money.js";

const inr = (minor: bigint) => money(minor, "INR");

describe("currencies", () => {
  it("knows how many decimals a currency has", () => {
    expect(currencyExponent("INR")).toBe(2);
    expect(currencyExponent("AED")).toBe(2);
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("KWD")).toBe(3);
    expect(currencyExponent("BHD")).toBe(3);
    expect(currencyExponent("OMR")).toBe(3);
    expect(currencyExponent("XYZ")).toBe(2); // an unlisted code is taken to have two
    for (const bad of ["inr", "RS", "RUPEE", "", "IN1"])
      expect(() => currencyExponent(bad), bad).toThrow(/currency/i);
    expect(() => money(1n, "rs")).toThrow(/currency/i);
  });

  it("moves between text and minor units without a float", () => {
    expect(moneyFromDecimal("57712.5", "INR")).toEqual(inr(5771250n));
    expect(moneyFromDecimal(dec("1803362.50"), "INR")).toEqual(inr(180336250n));
    expect(moneyFromDecimal("1234.5", "JPY")).toEqual(money(1235n, "JPY"));
    expect(moneyFromDecimal("1.2345", "KWD")).toEqual(money(1235n, "KWD"));
    expect(moneyFromDecimal("0.005", "INR")).toEqual(inr(1n));
    expect(moneyFromDecimal("0.005", "INR", "down")).toEqual(inr(0n));
    expect(moneyToFixed(inr(5771250n))).toBe("57712.50");
    expect(moneyToFixed(money(1235n, "JPY"))).toBe("1235");
    expect(moneyToFixed(money(-5n, "KWD"))).toBe("-0.005");
    expect(moneyToDecimal(inr(5771250n)).toString()).toBe("57712.5");
  });
});

describe("arithmetic", () => {
  it("adds and subtracts in one currency only", () => {
    expect(addMoney(inr(100n), inr(250n))).toEqual(inr(350n));
    expect(subMoney(inr(100n), inr(250n))).toEqual(inr(-150n));
    expect(sumMoney([inr(1n), inr(2n), inr(3n)], "INR")).toEqual(inr(6n));
    expect(sumMoney([], "AED")).toEqual(money(0n, "AED"));
    expect(() => addMoney(inr(1n), money(1n, "AED"))).toThrow(/INR.*AED|AED.*INR/);
    expect(() => sumMoney([inr(1n)], "AED")).toThrow(/Cannot combine/);
    expect(compareMoney(inr(1n), inr(2n))).toBe(-1);
    expect(compareMoney(inr(2n), inr(2n))).toBe(0);
    expect(compareMoney(inr(3n), inr(2n))).toBe(1);
  });

  it("multiplies by a quantity or a percentage and rounds to the minor unit", () => {
    expect(mulMoney(inr(135000n), "42.75")).toEqual(inr(5771250n)); // 1350.00 x 42.75
    expect(mulMoney(inr(100n), "0.333")).toEqual(inr(33n));
    expect(mulMoney(inr(100n), "0.335")).toEqual(inr(34n)); // half up
    expect(mulMoney(inr(100n), "0.335", "half-even")).toEqual(inr(34n));
    expect(mulMoney(inr(100n), "0.325", "half-even")).toEqual(inr(32n));
    expect(mulMoney(inr(-100n), "0.335")).toEqual(inr(-34n));
    expect(mulMoney(inr(100n), dec("2"))).toEqual(inr(200n));
  });
});

describe("splitting an amount", () => {
  it("shares by weights so that the parts always add up to the whole", () => {
    // The reference's 60 / 30 / 10 on 18,03,363.00
    expect(allocate(inr(180336300n), [60n, 30n, 10n]).map((m) => m.minor)).toEqual([
      108201780n,
      54100890n,
      18033630n,
    ]);
    // One paisa cannot be cut in three: the largest remainders get the odd units.
    expect(allocate(inr(100n), [1n, 1n, 1n]).map((m) => m.minor)).toEqual([34n, 33n, 33n]);
    expect(allocate(inr(101n), [1n, 1n, 1n]).map((m) => m.minor)).toEqual([34n, 34n, 33n]);
    expect(allocate(inr(5n), [3n, 7n]).map((m) => m.minor)).toEqual([2n, 3n]); // 1.5 and 3.5: a tie goes to the first
    expect(allocate(inr(10n), [0n, 5n, 0n]).map((m) => m.minor)).toEqual([0n, 10n, 0n]);
    expect(allocate(inr(-100n), [1n, 1n, 1n]).map((m) => m.minor)).toEqual([-34n, -33n, -33n]);
    expect(allocate(inr(0n), [1n, 2n]).map((m) => m.minor)).toEqual([0n, 0n]);
    for (const total of [1n, 7n, 99n, 100n, 180336250n, 999999999999n]) {
      for (const weights of [[60n, 30n, 10n], [1n, 1n, 1n], [5n, 95n], [33n, 33n, 34n], [1n]]) {
        const parts = allocate(inr(total), weights);
        expect(parts.reduce((s, p) => s + p.minor, 0n)).toBe(total);
        expect(parts.every((p) => p.minor >= 0n && p.currency === "INR")).toBe(true);
      }
    }
  });

  it("refuses weights that cannot be shared by", () => {
    expect(() => allocate(inr(100n), [])).toThrow(/weight/i);
    expect(() => allocate(inr(100n), [0n, 0n])).toThrow(/weight/i);
    expect(() => allocate(inr(100n), [1n, -1n])).toThrow(/weight/i);
  });
});

describe("rounding a total", () => {
  it("rounds to the whole unit and reports the difference", () => {
    expect(roundMoney(inr(180336250n), { to: "unit" })).toEqual({
      rounded: inr(180336300n),
      difference: inr(50n),
    });
    expect(roundMoney(inr(180336249n), { to: "unit" })).toEqual({
      rounded: inr(180336200n),
      difference: inr(-49n),
    });
    expect(roundMoney(inr(180336250n), { to: "none" })).toEqual({
      rounded: inr(180336250n),
      difference: inr(0n),
    });
    expect(roundMoney(inr(250n), { to: "unit", mode: "half-even" }).rounded).toEqual(inr(200n));
    expect(roundMoney(inr(250n), { to: "unit", mode: "down" }).rounded).toEqual(inr(200n));
    expect(roundMoney(inr(201n), { to: "unit", mode: "up" }).rounded).toEqual(inr(300n));
    expect(roundMoney(inr(-250n), { to: "unit" }).rounded).toEqual(inr(-300n));
  });

  it("rounds to a step of minor units and to currencies without or with three decimals", () => {
    expect(roundMoney(inr(1232n), { to: { minorStep: 5n } }).rounded).toEqual(inr(1230n)); // nearest 0.05
    expect(roundMoney(inr(1233n), { to: { minorStep: 5n } }).rounded).toEqual(inr(1235n));
    expect(roundMoney(inr(123456n), { to: { minorStep: 1000n } }).rounded).toEqual(inr(123000n)); // nearest 10.00
    expect(roundMoney(money(1235n, "JPY"), { to: "unit" }).rounded).toEqual(money(1235n, "JPY"));
    expect(roundMoney(money(1500n, "KWD"), { to: "unit" }).rounded).toEqual(money(2000n, "KWD"));
    expect(() => roundMoney(inr(1n), { to: { minorStep: 0n } })).toThrow(/step/i);
  });
});
