import { describe, expect, it } from "vitest";
import { CutListError, cutListTotals, type CutPart } from "../src/index.js";

const part = (over: Partial<CutPart> = {}): CutPart => ({
  lengthMm: "2100",
  widthMm: "560",
  thicknessMm: "18",
  quantity: 2,
  material: "Plywood BWP",
  bandLong: 2,
  bandShort: 0,
  ...over,
});

describe("what a cut list adds up to", () => {
  it("adds pieces, area and edge band per board, exactly", () => {
    const totals = cutListTotals([
      // Two sides of a wardrobe: 2100 x 560, both long edges banded.
      part(),
      // Five shelves: 864 x 540, one long edge banded.
      part({ lengthMm: "864", widthMm: "540", quantity: 5, bandLong: 1 }),
      // A back of thinner board, no band.
      part({ lengthMm: "2100", widthMm: "900", thicknessMm: "6", quantity: 1, bandLong: 0 }),
    ]);
    expect(totals.boards).toEqual([
      // 2 x 2.1 x 0.56 = 2.352; 5 x 0.864 x 0.54 = 2.3328. Band: 2 x 2 x 2.1 + 5 x 0.864 = 12.72.
      { material: "Plywood BWP", thicknessMm: "18", pieces: 7, areaSqM: "4.685", bandM: "12.720" },
      { material: "Plywood BWP", thicknessMm: "6", pieces: 1, areaSqM: "1.890", bandM: "0.000" },
    ]);
    expect(totals).toMatchObject({ pieces: 8, areaSqM: "6.575", bandM: "12.720" });
  });

  it("takes a board to be the same whatever the case of its name or the zeros of its thickness", () => {
    const totals = cutListTotals([
      part({ material: "MDF", thicknessMm: "18.000", quantity: 1, bandLong: 0 }),
      part({ material: " mdf ", thicknessMm: "18", quantity: 1, bandLong: 0, bandShort: 2 }),
      part({ material: "MDF", thicknessMm: "18.5", quantity: 1, bandLong: 0 }),
    ]);
    expect(totals.boards.map((b) => [b.material, b.thicknessMm, b.pieces, b.bandM])).toEqual([
      ["MDF", "18", 2, "1.120"],
      ["MDF", "18.5", 1, "0.000"],
    ]);
  });

  it("keeps fractions of a millimetre, and rounds once at the end", () => {
    // 3 x 333.333 x 333.333 = 333,332.666667 mm2: a third of a square metre, rounded half up at the third decimal.
    const totals = cutListTotals([
      part({ lengthMm: "333.333", widthMm: "333.333", quantity: 3, bandLong: 1, bandShort: 1 }),
    ]);
    expect(totals.areaSqM).toBe("0.333");
    // 3 x (333.333 + 333.333) = 1,999.998 mm.
    expect(totals.bandM).toBe("2.000");
    expect(cutListTotals([])).toEqual({ boards: [], pieces: 0, areaSqM: "0.000", bandM: "0.000" });
  });

  it("refuses sizes, counts and bands that are not possible, and says which part", () => {
    const refused = (parts: CutPart[]): CutListError => {
      try {
        cutListTotals(parts);
      } catch (err) {
        if (err instanceof CutListError) return err;
      }
      throw new Error("was not refused");
    };
    expect(refused([part(), part({ lengthMm: "0" })])).toMatchObject({ code: "invalid_size", at: 1 });
    expect(refused([part({ widthMm: "12.3456" })])).toMatchObject({ code: "invalid_size", at: 0 });
    expect(refused([part({ thicknessMm: "-18" })])).toMatchObject({ code: "invalid_size", at: 0 });
    expect(refused([part({ quantity: 0 })])).toMatchObject({ code: "invalid_quantity", at: 0 });
    expect(refused([part({ quantity: 1.5 })])).toMatchObject({ code: "invalid_quantity", at: 0 });
    expect(refused([part({ bandLong: 3 })])).toMatchObject({ code: "invalid_band", at: 0 });
    expect(refused([part({ bandShort: -1 })])).toMatchObject({ code: "invalid_band", at: 0 });
  });
});
