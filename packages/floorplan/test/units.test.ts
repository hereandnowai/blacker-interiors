import { describe, expect, it } from "vitest";
import {
  areaIn,
  lengthText,
  mm2Text,
  mmText,
  parseLength,
  parseStatedDimensions,
  readRoomList,
  ROOM_TYPES,
  um2OfMm2Text,
  UM2_PER_SQFT,
  umOfMmText,
} from "../src/index.js";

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

describe("a bare number", () => {
  it("is read in the workspace's own unit when there is one", () => {
    expect(parseLength("10", "ft")).toBe(3_048_000);
    expect(parseLength("10.5", "ft")).toBe(3_200_400);
    expect(parseLength("120", "in")).toBe(3_048_000);
    expect(parseLength("3000", "mm")).toBe(3_000_000);
    expect(parseLength("300", "cm")).toBe(3_000_000);
    expect(parseLength("3.2", "m")).toBe(3_200_000);
    // What says its unit keeps it, whatever the workspace's unit is.
    expect(parseLength(`10'6"`, "mm")).toBe(3_200_400);
    expect(parseLength("3 m", "ft")).toBe(3_000_000);
    expect(parseLength("ten", "ft")).toBeNull();
  });
});

describe("lengths and areas as the database keeps them", () => {
  it("are millimetres with three decimals and square millimetres with six, exactly", () => {
    expect(mmText(3_048_000)).toBe("3048.000");
    expect(mmText(2_857_500)).toBe("2857.500");
    expect(mmText(25)).toBe("0.025");
    expect(mmText(0)).toBe("0.000");
    expect(() => mmText(-1)).toThrow(RangeError);
    expect(() => mmText(1.5)).toThrow(RangeError);
    expect(umOfMmText("3048.000")).toBe(3_048_000);
    expect(umOfMmText("2857.5")).toBe(2_857_500);
    expect(umOfMmText(" 0.025 ")).toBe(25);
    expect(umOfMmText(mmText(2_133_600))).toBe(2_133_600);
    for (const text of ["", "1.2345", "-1", "abc"]) expect(() => umOfMmText(text), text).toThrow(RangeError);
    const area = 3_048_000n * 3_657_600n;
    expect(mm2Text(area)).toBe("11148364.800000");
    expect(mm2Text(1n)).toBe("0.000001");
    expect(() => mm2Text(-1n)).toThrow(RangeError);
    expect(um2OfMm2Text("11148364.800000")).toBe(area);
    expect(um2OfMm2Text("11148364.8")).toBe(area);
    expect(um2OfMm2Text(" 12 ")).toBe(12_000_000n);
    for (const text of ["", "1.2345678", "-1", "abc"])
      expect(() => um2OfMm2Text(text), text).toThrow(RangeError);
  });
});

describe("a typed room list", () => {
  const row = (name: string, type: string, width: string, length: string) => ({ name, type, width, length });

  it("is read line by line, in feet and inches, in metric, or in the workspace's own unit", () => {
    const { entries, problems } = readRoomList(
      [
        row(" Bed room ", "bedroom", `10'0"`, ` 12'0" `),
        row("", "other", "", " "), // an empty line is passed over
        row("Kitchen", "kitchen", "2.7 m", "2900mm"),
        row("Living", "living", "11.5", "14"),
      ],
      "ft",
    );
    expect(problems).toEqual([]);
    expect(entries).toEqual([
      {
        name: "Bed room",
        type: "bedroom",
        widthUm: 3_048_000,
        lengthUm: 3_657_600,
        statedText: `10'0" x 12'0"`,
      },
      {
        name: "Kitchen",
        type: "kitchen",
        widthUm: 2_700_000,
        lengthUm: 2_900_000,
        statedText: "2.7 m x 2900mm",
      },
      { name: "Living", type: "living", widthUm: 3_505_200, lengthUm: 4_267_200, statedText: "11.5 x 14" },
    ]);
    expect(readRoomList([])).toEqual({ entries: [], problems: [] });
    expect(ROOM_TYPES).toContain("master_bedroom");
    expect(ROOM_TYPES).toHaveLength(14);
  });

  it("names what cannot be read, and then takes none of the list", () => {
    const { entries, problems } = readRoomList([
      row("Bed room", "bedroom", `10'`, `12'`),
      row("", "bedroom", `10'`, `12'`),
      row("n".repeat(121), "garage", "ten feet", ""),
      row("Tiny", "other", "5 cm", "200 m"),
      row("Bare", "other", "10", `12'`), // no unit, and the workspace's is not given
      row("Long", "other", `1${"0".repeat(40)}'`, `12'`),
    ]);
    expect(entries).toEqual([]);
    expect(problems).toEqual([
      { index: 1, field: "name", code: "missing" },
      { index: 2, field: "name", code: "too_long" },
      { index: 2, field: "type", code: "unknown_type" },
      { index: 2, field: "width", code: "not_a_length" },
      { index: 2, field: "length", code: "missing" },
      { index: 3, field: "width", code: "too_small" },
      { index: 3, field: "length", code: "too_large" },
      { index: 4, field: "width", code: "not_a_length" },
      { index: 5, field: "width", code: "not_a_length" },
    ]);
  });
});

describe("a length as a person reads it", () => {
  it("is written in the workspace's own unit, and reads back as the same length", () => {
    expect(lengthText(3_048_000, "ft")).toBe(`10'0"`);
    expect(lengthText(2_857_500, "ft")).toBe(`9'4.5"`);
    expect(lengthText(3_200_400, "ft")).toBe(`10'6"`);
    // Just under a foot rounds up to the next foot, not to twelve inches.
    expect(lengthText(3_047_999, "ft")).toBe(`10'0"`);
    expect(lengthText(0, "ft")).toBe(`0'0"`);
    expect(lengthText(3_200_400, "in")).toBe(`126"`);
    expect(lengthText(3_200_000, "m")).toBe("3.2 m");
    expect(lengthText(3_000_000, "m")).toBe("3 m");
    expect(lengthText(2_857_500, "m")).toBe("2.858 m");
    expect(lengthText(3_205_000, "cm")).toBe("320.5 cm");
    expect(lengthText(3_200_400, "mm")).toBe("3200 mm");
    for (const [um, unit] of [
      [3_048_000, "ft"],
      [2_857_500, "ft"],
      [3_200_000, "m"],
      [3_205_000, "cm"],
      [3_200_000, "mm"],
      [3_200_400, "in"],
    ] as const)
      expect(parseLength(lengthText(um, unit)), `${String(um)} ${unit}`).toBe(um);
    expect(() => lengthText(-1, "m")).toThrow(RangeError);
    expect(() => lengthText(Number.NaN, "m")).toThrow(RangeError);
  });
});
