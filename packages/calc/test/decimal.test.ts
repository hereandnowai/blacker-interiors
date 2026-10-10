import { describe, expect, it } from "vitest";
import { dec, Dec } from "../src/decimal.js";

describe("exact decimals", () => {
  it("reads plain decimal text and nothing else", () => {
    expect(dec("71.5").toString()).toBe("71.5");
    expect(dec("-0.050").toString()).toBe("-0.05");
    expect(dec("1650").toString()).toBe("1650");
    expect(dec("+2.75").toString()).toBe("2.75");
    expect(dec(".5").toString()).toBe("0.5");
    expect(dec("5.").toString()).toBe("5");
    expect(dec(12n).toString()).toBe("12");
    expect(dec("000.000").toString()).toBe("0");
    for (const bad of ["", " ", "1e3", "1,000", "0x10", "NaN", "Infinity", "1.2.3", "--1", "१२", "1 000"])
      expect(() => dec(bad), bad).toThrow(/not a decimal number/i);
    expect(() => dec("1".repeat(60))).toThrow(/too long/i);
  });

  it("adds, subtracts and multiplies exactly", () => {
    expect(dec("0.1").add(dec("0.2")).toString()).toBe("0.3"); // the sum a float gets wrong
    expect(dec("26").mul(dec("2.75")).toString()).toBe("71.5");
    expect(dec("42.75").mul(dec("1350")).toString()).toBe("57712.5");
    expect(dec("10").sub(dec("10.01")).toString()).toBe("-0.01");
    expect(dec("-3").mul(dec("-0.5")).toString()).toBe("1.5");
    expect(dec("123456789012345678901234567890.123").mul(dec("1000")).toString()).toBe(
      "123456789012345678901234567890123",
    );
    expect(dec("2").neg().toString()).toBe("-2");
    expect(dec("0").neg().toString()).toBe("0");
  });

  it("divides to a fixed number of places, rounding half away from zero", () => {
    expect(dec("1").div(dec("3"), 4).toString()).toBe("0.3333");
    expect(dec("2").div(dec("3"), 4).toString()).toBe("0.6667");
    expect(dec("1").div(dec("8"), 2).toString()).toBe("0.13"); // 0.125 rounds up
    expect(dec("-1").div(dec("8"), 2).toString()).toBe("-0.13");
    expect(dec("100").div(dec("118"), 6).toString()).toBe("0.847458");
    expect(() => dec("1").div(dec("0"), 2)).toThrow(/division by zero/i);
    expect(() => dec("1").div(dec("3"), -1)).toThrow(/places/i);
  });

  it("rounds half up, half even, down and up, to any place", () => {
    const round = (v: string, places: number, mode?: "half-up" | "half-even" | "down" | "up"): string =>
      dec(v).round(places, mode).toString();
    expect(round("1803362.5", 0)).toBe("1803363");
    expect(round("2.5", 0)).toBe("3");
    expect(round("-2.5", 0)).toBe("-3");
    expect(round("2.5", 0, "half-even")).toBe("2");
    expect(round("3.5", 0, "half-even")).toBe("4");
    expect(round("2.51", 0, "half-even")).toBe("3");
    expect(round("2.999", 2, "down")).toBe("2.99");
    expect(round("-2.999", 2, "down")).toBe("-2.99");
    expect(round("2.001", 2, "up")).toBe("2.01");
    expect(round("-2.001", 2, "up")).toBe("-2.01");
    expect(round("2.000", 2, "up")).toBe("2");
    expect(round("1234.5", -2)).toBe("1200"); // to the hundred
    expect(round("1250", -2)).toBe("1300");
    expect(round("7.1", 3)).toBe("7.1"); // already finer than asked
  });

  it("compares and reports sign", () => {
    expect(dec("2.50").eq(dec("2.5"))).toBe(true);
    expect(dec("2.5").cmp(dec("2.49"))).toBe(1);
    expect(dec("-1").cmp(dec("0"))).toBe(-1);
    expect(dec("0.0").isZero()).toBe(true);
    expect(dec("-0.01").isNegative()).toBe(true);
    expect(dec("0").isNegative()).toBe(false);
    expect(dec("3").abs().eq(dec("-3").abs())).toBe(true);
  });

  it("turns into scaled whole numbers and fixed text", () => {
    expect(dec("57712.5").toScaledInteger(2)).toBe(5771250n);
    expect(dec("0.005").toScaledInteger(2)).toBe(1n); // rounds half up
    expect(dec("-0.005").toScaledInteger(2)).toBe(-1n);
    expect(dec("12.3456").toScaledInteger(3, "down")).toBe(12345n);
    expect(dec("57712.5").toFixed(2)).toBe("57712.50");
    expect(dec("-0.5").toFixed(0)).toBe("-1");
    expect(dec("7").toFixed(3)).toBe("7.000");
    expect(Dec.fromScaled(5771250n, 2).toString()).toBe("57712.5");
    expect(Dec.fromScaled(-5n, 3).toString()).toBe("-0.005");
    expect(() => Dec.fromScaled(1n, -1)).toThrow(/places/i);
  });
});
