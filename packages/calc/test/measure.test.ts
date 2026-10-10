import { describe, expect, it } from "vitest";
import {
  area,
  convertArea,
  fromMicrometres,
  millimetresToMicrometres,
  micrometresToMillimetres,
  product,
  toMicrometres,
} from "../src/measure.js";

const ft = (value: string): bigint => toMicrometres(value, "ft");

describe("lengths", () => {
  it("turns what people type into exact micrometres", () => {
    expect(ft("1")).toBe(304_800n);
    expect(ft("2.75")).toBe(838_200n);
    expect(ft("9.5")).toBe(2_895_600n);
    expect(toMicrometres("1", "in")).toBe(25_400n);
    expect(toMicrometres("7.5", "in")).toBe(190_500n);
    expect(toMicrometres("1", "m")).toBe(1_000_000n);
    expect(toMicrometres("2.4384", "m")).toBe(2_438_400n); // 8 ft
    expect(toMicrometres("120", "cm")).toBe(1_200_000n);
    expect(toMicrometres("18", "mm")).toBe(18_000n);
    expect(toMicrometres("0.0005", "mm")).toBe(1n); // finer than a micrometre: rounded half up
    expect(toMicrometres("0", "ft")).toBe(0n);
    expect(() => toMicrometres("-1", "ft")).toThrow(/negative/i);
    expect(() => toMicrometres("ten", "ft")).toThrow(/not a decimal number/i);
    expect(() => toMicrometres("100000", "m")).toThrow(/too large/i);
  });

  it("shows micrometres in any unit, and moves to and from the database's millimetres", () => {
    expect(fromMicrometres(838_200n, "ft", 2)).toBe("2.75");
    expect(fromMicrometres(838_200n, "m", 3)).toBe("0.838");
    expect(fromMicrometres(838_200n, "mm", 0)).toBe("838");
    expect(fromMicrometres(304_800n, "in", 0)).toBe("12");
    expect(fromMicrometres(1_000_000n, "ft", 2)).toBe("3.28");
    expect(millimetresToMicrometres("838.200")).toBe(838_200n); // numeric(14,3) as text
    expect(millimetresToMicrometres("7924.8")).toBe(7_924_800n);
    expect(micrometresToMillimetres(838_200n)).toBe("838.200");
    expect(micrometresToMillimetres(1n)).toBe("0.001");
    expect(() => fromMicrometres(-1n, "ft", 2)).toThrow(/negative/i);
  });
});

describe("areas", () => {
  it("reproduces the areas of the reference quote in square feet", () => {
    const sqft = (w: string, h: string): string => area(ft(w), ft(h), "sqft").toString();
    expect(sqft("26", "2.75")).toBe("71.5");
    expect(sqft("4.5", "9.5")).toBe("42.75");
    expect(sqft("35", "4.5")).toBe("157.5");
    expect(sqft("2.5", "7")).toBe("17.5");
    expect(sqft("10", "9.5")).toBe("95");
    expect(sqft("4", "2")).toBe("8"); // the reference states 15 here: a warning, not this function's business
  });

  it("works the same lengths out in square metres, to the precision asked for", () => {
    expect(area(ft("26"), ft("2.75"), "sqm").toString()).toBe("6.64"); // 6.6425...
    expect(area(ft("26"), ft("2.75"), "sqm", 4).toString()).toBe("6.6426");
    expect(area(ft("10"), ft("10"), "sqm", 3).toString()).toBe("9.29");
    expect(area(toMicrometres("3", "m"), toMicrometres("2.5", "m"), "sqm").toString()).toBe("7.5");
    expect(area(toMicrometres("1", "m"), toMicrometres("1", "m"), "sqft").toString()).toBe("10.76");
    expect(area(0n, ft("5"), "sqft").toString()).toBe("0");
    expect(() => area(-1n, 1n, "sqft")).toThrow(/negative/i);
    expect(() => area(1n, 1n, "sqft", -1)).toThrow(/places/i);
  });

  it("multiplies any number of lengths in one unit (running length, area, volume)", () => {
    expect(product([ft("12.5")], "ft").toString()).toBe("12.5");
    expect(product([ft("7"), ft("7"), ft("2")], "ft").toString()).toBe("98"); // cubic feet
    expect(
      product(
        [toMicrometres("2", "m"), toMicrometres("0.6", "m"), toMicrometres("0.45", "m")],
        "m",
        3,
      ).toString(),
    ).toBe("0.54");
    expect(() => product([], "ft")).toThrow(/at least one/i);
  });

  it("converts a stated area between the two systems exactly, then rounds", () => {
    expect(convertArea("840", "sqft", "sqm").toString()).toBe("78.04"); // 840 x 0.09290304
    expect(convertArea("78.04", "sqm", "sqft").toString()).toBe("840.02");
    expect(convertArea("1", "sqm", "sqft", 4).toString()).toBe("10.7639");
    expect(convertArea("12", "sqft", "sqft").toString()).toBe("12");
    expect(convertArea("12.345", "sqm", "sqm").toString()).toBe("12.35");
  });
});
