import { describe, expect, it } from "vitest";
import { computeQuote, materialRequirement, RequirementError, shortfall } from "../src/index.js";
import { BLACKER_216_4 } from "./fixtures/blacker-216-4.js";

describe("materialRequirement", () => {
  // One square foot of wardrobe: plywood, laminate with 10% wastage, and hinges.
  const RECIPES = {
    wardrobe: [
      { materialId: "plywood", perUnit: "0.045" },
      { materialId: "laminate", perUnit: "0.0625", wastagePercent: "10" },
      { materialId: "hinge", perUnit: "0.5" },
    ],
    loft: [
      { materialId: "plywood", perUnit: "0.04", wastagePercent: "5" },
      { materialId: "laminate", perUnit: "0.0625", wastagePercent: "10" },
    ],
  };

  it("multiplies each line's quantity by what one unit of its item uses, and adds a material up over the lines", () => {
    const need = materialRequirement(
      [
        { id: "0:0", itemId: "wardrobe", quantity: "56" },
        { id: "0:1", itemId: "loft", quantity: "24.5" },
        { id: "1:0", itemId: "wardrobe", quantity: "42.25" },
      ],
      RECIPES,
    );
    expect(need.withoutRecipe).toEqual([]);
    expect(need.needs).toEqual([
      // 98.25 sq.ft of wardrobe at 0.045 and 24.5 of loft at 0.04: 4.42125 + 0.98, the loft's with 5% on top.
      { materialId: "plywood", net: "5.401", quantity: "5.451", lines: ["0:0", "0:1", "1:0"] },
      // 122.75 sq.ft at 0.0625 is 7.671875; with 10% it is 8.4390625, rounded up.
      { materialId: "laminate", net: "7.672", quantity: "8.44", lines: ["0:0", "0:1", "1:0"] },
      { materialId: "hinge", net: "49.125", quantity: "49.125", lines: ["0:0", "1:0"] },
    ]);
  });

  it("rounds once at the end: what to have goes up to the next thousandth, never down", () => {
    const one = (quantity: string, perUnit: string, wastagePercent?: string) =>
      materialRequirement([{ id: "a", itemId: "x", quantity }], {
        x: [{ materialId: "m", perUnit, ...(wastagePercent ? { wastagePercent } : {}) }],
      }).needs[0];
    expect(one("3", "0.3333")).toMatchObject({ net: "1", quantity: "1" }); // 0.9999
    expect(one("1", "0.0001")).toMatchObject({ net: "0", quantity: "0.001" });
    expect(one("7", "0.1429", "2.5")).toMatchObject({ net: "1", quantity: "1.026" }); // 1.0003 and 1.02530...
    expect(one("10", "2")).toMatchObject({ net: "20", quantity: "20" });
    expect(one("0", "2", "10")).toMatchObject({ net: "0", quantity: "0" });
    expect(one("100", "1", "100")).toMatchObject({ net: "100", quantity: "200" });
    // Three thousand lines of a third each are a thousand, not 999.9 or 1000.2.
    const many = materialRequirement(
      Array.from({ length: 3000 }, (_, i) => ({ id: String(i), itemId: "x", quantity: "0.3333" })),
      { x: [{ materialId: "m", perUnit: "1" }] },
    );
    expect(many.needs[0]).toMatchObject({ net: "999.9", quantity: "999.9" });
  });

  it("lists the lines whose item has no recipe, and leaves them out of the sums", () => {
    const need = materialRequirement(
      [
        { id: "0:0", itemId: "wardrobe", quantity: "10" },
        { id: "0:1", itemId: "false-ceiling", quantity: "120" },
        { id: "0:2", itemId: "empty", quantity: "5" },
      ],
      { ...RECIPES, empty: [] },
    );
    expect(need.withoutRecipe).toEqual(["0:1", "0:2"]);
    expect(need.needs.map((n) => [n.materialId, n.quantity])).toEqual([
      ["plywood", "0.45"],
      ["laminate", "0.688"],
      ["hinge", "5"],
    ]);
    expect(materialRequirement([], RECIPES)).toEqual({ needs: [], withoutRecipe: [] });
  });

  it("works from the quantities the engine found for the reference quote", () => {
    const result = computeQuote(BLACKER_216_4);
    // Every line that was measured or counted, as if each were picked from one catalogue item.
    const lines = result.sections.flatMap((section) =>
      section.lines
        .filter((line) => line.quantity !== null && line.kind !== "lump_sum")
        .map((line) => ({ id: line.id, itemId: "item", quantity: line.quantity ?? "0" })),
    );
    expect(lines.length).toBeGreaterThan(10);
    const need = materialRequirement(lines, { item: [{ materialId: "board", perUnit: "1" }] });
    // One unit of board for each unit of every line: the sum of the quote's quantities, to the thousandth.
    const sum = lines.reduce((total, line) => total + Math.round(Number(line.quantity) * 1000), 0);
    expect(need.needs).toHaveLength(1);
    expect(Math.round(Number(need.needs[0]?.quantity) * 1000)).toBe(sum);
    expect(need.needs[0]?.net).toBe(need.needs[0]?.quantity);
    expect(need.needs[0]?.lines).toHaveLength(lines.length);
  });

  it("refuses what is not a quantity, a recipe of nothing, and a wastage beyond 100 percent", () => {
    const run = (quantity: string, perUnit: string, wastagePercent?: string) => () =>
      materialRequirement([{ id: "a", itemId: "x", quantity }], {
        x: [{ materialId: "m", perUnit, ...(wastagePercent ? { wastagePercent } : {}) }],
      });
    for (const bad of [run("-1", "1"), run("many", "1"), run("1.23456", "1")]) {
      expect(bad).toThrow(RequirementError);
      expect(bad).toThrow(/quantity/);
    }
    for (const bad of [
      run("1", "0"),
      run("1", "-2"),
      run("1", "0.00001"),
      run("1", "1", "100.01"),
      run("1", "1", "-5"),
      run("1", "1", "ten"),
    ])
      expect(bad).toThrow(RequirementError);
    try {
      run("1", "0")();
    } catch (err) {
      expect(err).toMatchObject({ code: "invalid_recipe", at: "x" });
    }
  });
});

describe("shortfall", () => {
  it("is what is needed less what is already there, and never less than nothing", () => {
    expect(shortfall("5.451", [])).toBe("5.451");
    expect(shortfall("5.451", ["2", "1.2"])).toBe("2.251");
    expect(shortfall("5.451", ["5.451"])).toBe("0");
    expect(shortfall("5.451", ["4", "4"])).toBe("0");
    expect(shortfall("0", ["0"])).toBe("0");
    expect(shortfall("10", ["0.001"])).toBe("9.999");
    expect(() => shortfall("-1", [])).toThrow(RequirementError);
    expect(() => shortfall("1", ["some"])).toThrow(RequirementError);
  });
});
