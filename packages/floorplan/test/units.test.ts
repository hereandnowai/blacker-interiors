import { describe, expect, it } from "vitest";
import { areaIn, parseLength, parseStatedDimensions, UM2_PER_SQFT } from "../src/index.js";

describe("a length as it is written", () => {
  it("reads feet and inches the way plans write them", () => {
    expect(parseLength(`10'0"`)).toBe(3_048_000);
    expect(parseLength(`9'4.5"`)).toBe(2_857_500);
    expect(parseLength(`4'`)).toBe(1_219_200);
    expect(parseLength(` 10' `)).toBe(3_048_000);
    expect(parseLength(`6"`)).toBe(152_400);
    expect(parseLength(`11’6”`)).toBe(3_505_200);
    expect(parseLength("10 ft 6 in")).toBe(3_200_400);
    expect(parseLength(`5'1.5`)).toBe(1_562_100);
    // A thousandth of an inch is 25.4 micrometres: rounded to the micrometre.
    expect(parseLength(`0.001"`)).toBe(25);
  });

  it("reads metric lengths that say their unit", () => {
    expect(parseLength("3 m")).toBe(3_000_000);
    expect(parseLength("3.25m")).toBe(3_250_000);
    expect(parseLength("300 cm")).toBe(3_000_000);
    expect(parseLength("1200mm")).toBe(1_200_000);
    expect(parseLength("1200 MM")).toBe(1_200_000);
  });

  it("refuses what is not a length", () => {
    // Twelve inches are a foot, and a bare number does not say its unit.
    for (const text of [`5'12"`, "abc", "1200", "", `-3'`, "3 km", `1'2'3"`])
      expect(parseLength(text), text).toBeNull();
  });

  it("reads a room's size as two lengths", () => {
    expect(parseStatedDimensions(`10'0"x12'0"`)).toEqual({ widthUm: 3_048_000, heightUm: 3_657_600 });
    expect(parseStatedDimensions(`11'6" X 14'4.5"`)).toEqual({ widthUm: 3_505_200, heightUm: 4_381_500 });
    expect(parseStatedDimensions("3.2 m × 4 m")).toEqual({ widthUm: 3_200_000, heightUm: 4_000_000 });
    expect(parseStatedDimensions(`10' by 12'`)).toEqual({ widthUm: 3_048_000, heightUm: 3_657_600 });
    for (const text of [`10'x`, `10'x12'x8'`, `0'x10'`, `10'x0"`, "ten by twelve", `10'`])
      expect(parseStatedDimensions(text), text).toBeNull();
  });
});

describe("an area as it is shown", () => {
  it("is exact: ten feet by twelve is 120.00 sq.ft", () => {
    const area = 3_048_000n * 3_657_600n;
    expect(areaIn(area, "sqft")).toBe("120.00");
    expect(areaIn(area, "sqft", 0)).toBe("120");
    expect(areaIn(area, "sqm")).toBe("11.15");
    expect(areaIn(area, "sqm", 4)).toBe("11.1484");
    expect(areaIn(0n, "sqft")).toBe("0.00");
  });

  it("rounds half up", () => {
    // 34.125 sq.ft exactly.
    expect(areaIn((UM2_PER_SQFT * 34_125n) / 1000n, "sqft")).toBe("34.13");
    expect(areaIn((UM2_PER_SQFT * 34_124n) / 1000n, "sqft")).toBe("34.12");
    expect(areaIn((UM2_PER_SQFT * 5n) / 10n, "sqft", 0)).toBe("1");
  });

  it("refuses an area below nothing and decimals it cannot give", () => {
    expect(() => areaIn(-1n, "sqft")).toThrow(RangeError);
    expect(() => areaIn(1n, "sqft", 7)).toThrow(RangeError);
    expect(() => areaIn(1n, "sqft", 1.5)).toThrow(RangeError);
  });
});
