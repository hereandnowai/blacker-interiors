import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CATALOG_CATEGORIES,
  catalogItemProblem,
  createCatalogItemSchema,
  createPriceListSchema,
  DEFAULT_ROLE_PERMISSIONS,
  MEASURES,
  priceSchema,
  PRICING_KINDS,
  QUANTITY_UNITS,
  ROLE_KEYS,
  unitsFor,
  updateCatalogItemSchema,
  updatePriceListSchema,
} from "../src/index.js";

const sql = readFileSync(
  fileURLToPath(new URL("../../db/migrations/0021_catalogue.sql", import.meta.url)),
  "utf8",
);
const listAfter = (column: string): string[] => {
  const match = new RegExp(`${column} IN\\s*\\(([^)]*)\\)`).exec(sql);
  return (match?.[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, ""));
};

describe("catalogue vocabulary", () => {
  it("matches the CHECK constraints of the catalogue tables exactly", () => {
    expect(listAfter("category")).toEqual([...CATALOG_CATEGORIES]);
    expect(listAfter("pricing")).toEqual([...PRICING_KINDS]);
    expect(listAfter("measure")).toEqual([...MEASURES]);
  });

  it("offers each way of pricing its own units, all of them known", () => {
    for (const pricing of PRICING_KINDS) {
      expect(unitsFor(pricing).length, pricing).toBeGreaterThan(0);
      for (const unit of unitsFor(pricing)) expect(QUANTITY_UNITS).toContain(unit);
    }
    expect(unitsFor("area")).toContain("sqft");
    expect(unitsFor("area")).toContain("sqm");
    expect(unitsFor("lump_sum")).toEqual(["ls"]);
    expect(unitsFor("unit")).not.toContain("sqft");
  });

  it("lets the owner and the estimator keep the catalogue; the site supervisor does not see it", () => {
    const has = (role: (typeof ROLE_KEYS)[number], p: string): boolean =>
      (DEFAULT_ROLE_PERMISSIONS[role] as readonly string[]).includes(p);
    expect(ROLE_KEYS.filter((r) => has(r, "catalog.manage"))).toEqual(["owner_admin", "estimator"]);
    expect(ROLE_KEYS.filter((r) => !has(r, "catalog.read"))).toEqual(["site_supervisor"]);
  });
});

describe("catalogue items", () => {
  const item = { name: "Wardrobe", category: "module", pricing: "area", unit: "sqft" };

  it("accepts an ordinary item and tidies what was typed", () => {
    expect(
      createCatalogItemSchema.parse({
        ...item,
        name: "  Wardrobe ",
        code: " ",
        tags: [" Granite ", "civil"],
      }),
    ).toEqual({ ...item, code: null, tags: ["granite", "civil"], active: true });
    expect(
      createCatalogItemSchema.parse({
        name: "Shutter",
        category: "module",
        pricing: "formula",
        unit: "no",
        formula: "(W*H + 2*H*D) * rate",
        code: "SH-01",
        taxCode: "9403",
      }),
    ).toMatchObject({ formula: "(W*H + 2*H*D) * rate", code: "SH-01", taxCode: "9403" });
  });

  it("ties the unit, the formula and the measure to the way the item is priced", () => {
    const fails = (over: Record<string, unknown>, path: string): void => {
      const parsed = createCatalogItemSchema.safeParse({ ...item, ...over });
      expect(parsed.success, JSON.stringify(over)).toBe(false);
      expect(parsed.error?.issues[0]?.path[0]).toBe(path);
    };
    fails({ unit: "no" }, "unit");
    fails({ pricing: "lump_sum", unit: "sqft" }, "unit");
    fails({ pricing: "formula", unit: "no" }, "formula");
    fails({ formula: "W*H" }, "formula");
    fails({ pricing: "unit", unit: "no", measure: "W*D" }, "measure");
    fails({ name: "" }, "name");
    fails({ category: "furniture" }, "category");
    fails({ code: "has space" }, "code");
    fails({ tags: ["x".repeat(31)] }, "tags");
    fails({ tags: Array.from({ length: 21 }, (_, i) => `t${String(i)}`) }, "tags");
    expect(createCatalogItemSchema.safeParse({ ...item, price: 5 }).success).toBe(false);
    expect(catalogItemProblem({ pricing: "area", unit: "sqm", measure: "W*D" })).toBeNull();
    expect(catalogItemProblem({ pricing: "running_length", unit: "rft" })).toBeNull();
  });

  it("takes a partial change, with a cleared field as null", () => {
    expect(updateCatalogItemSchema.parse({ description: "", active: false })).toEqual({
      description: null,
      active: false,
    });
    expect(updateCatalogItemSchema.safeParse({}).success).toBe(false);
    expect(updateCatalogItemSchema.safeParse({ unit: "yards" }).success).toBe(false);
  });
});

describe("price lists and prices", () => {
  it("needs a currency and a period that runs forwards", () => {
    expect(
      createPriceListSchema.parse({ name: "Rate card 2026", currency: "INR", validFrom: "2026-01-01" }),
    ).toEqual({
      name: "Rate card 2026",
      currency: "INR",
      validFrom: "2026-01-01",
      active: true,
    });
    expect(
      createPriceListSchema.safeParse({
        name: "x",
        currency: "INR",
        validFrom: "2026-06-01",
        validTo: "2026-05-31",
      }).success,
    ).toBe(false);
    expect(
      createPriceListSchema.safeParse({
        name: "x",
        currency: "INR",
        validFrom: "2026-06-01",
        validTo: "2026-06-01",
      }).success,
    ).toBe(true);
    expect(
      createPriceListSchema.safeParse({ name: "x", currency: "inr", validFrom: "2026-06-01" }).success,
    ).toBe(false);
    expect(createPriceListSchema.safeParse({ name: "x", currency: "INR", validFrom: "1 June" }).success).toBe(
      false,
    );
    expect(updatePriceListSchema.parse({ validTo: null })).toEqual({ validTo: null });
    expect(updatePriceListSchema.safeParse({}).success).toBe(false);
    expect(updatePriceListSchema.safeParse({ currency: "AED" }).success).toBe(false); // a list keeps its currency
    expect(updatePriceListSchema.safeParse({ validFrom: "2026-06-02", validTo: "2026-06-01" }).success).toBe(
      false,
    );
  });

  it("takes prices in whole minor units, the cost being optional", () => {
    expect(priceSchema.parse({ sellMinor: 95000 })).toEqual({ sellMinor: 95000 });
    expect(priceSchema.parse({ sellMinor: 95000, costMinor: null })).toEqual({
      sellMinor: 95000,
      costMinor: null,
    });
    for (const bad of [
      { sellMinor: -1 },
      { sellMinor: 950.5 },
      { sellMinor: "950" },
      { costMinor: 5 },
      { sellMinor: 1, x: 1 },
    ])
      expect(priceSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});
