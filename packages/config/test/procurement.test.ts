import { describe, expect, it } from "vitest";
import {
  createStockLocationSchema,
  createVendorSchema,
  reorderLevelSchema,
  stockMovementSchema,
  stockTransferSchema,
  updateStockLocationSchema,
  updateVendorSchema,
  vendorPriceSchema,
} from "../src/index.js";

const ITEM = "3f2c1b8e-0d4a-4c8e-9a51-2b7f6c1d9e10";
const PLACE = "7a1d4c2e-5b6f-4d3a-8c9e-1f2a3b4c5d6e";
const PROJECT = "9e8d7c6b-5a4f-4e3d-9c2b-1a0f9e8d7c6b";
const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown): boolean =>
  schema.safeParse(value).success;

describe("vendors", () => {
  it("need only a name; what is typed is tidied, and an empty field is nothing", () => {
    expect(createVendorSchema.parse({ name: "  Sharon Ply Mart " })).toEqual({
      name: "Sharon Ply Mart",
      active: true,
    });
    expect(
      createVendorSchema.parse({
        name: "Sharon",
        code: "SPM-1",
        phone: "+91 (44) 2345-6789",
        email: "sales@sharon.example",
        country: "in",
        taxNumber: "33aaacs1234a1z5",
        notes: "  ",
      }),
    ).toMatchObject({ country: "IN", taxNumber: "33AAACS1234A1Z5", notes: null });
    for (const bad of [
      {},
      { name: "" },
      { name: "X", email: "not an address" },
      { name: "X", phone: "call me" },
      { name: "X", country: "India" },
      { name: "X", taxNumber: "12" },
      { name: "X", code: "has space" },
      { name: "X", owner: "me" },
    ])
      expect(ok(createVendorSchema, bad), JSON.stringify(bad)).toBe(false);
  });

  it("are changed field by field, with at least one field", () => {
    expect(updateVendorSchema.parse({ city: "Madurai", paymentTerms: "" })).toEqual({
      city: "Madurai",
      paymentTerms: null,
    });
    expect(ok(updateVendorSchema, { active: false })).toBe(true);
    expect(ok(updateVendorSchema, {})).toBe(false);
    expect(ok(updateVendorSchema, { name: "" })).toBe(false);
  });

  it("charge a price of nothing or more for a pack that holds more than nothing", () => {
    const price = { catalogItemId: ITEM, currency: "INR", priceMinor: 240000, validFrom: "2026-04-01" };
    expect(vendorPriceSchema.parse(price)).toMatchObject({ packSize: "1" });
    expect(
      vendorPriceSchema.parse({
        ...price,
        packSize: "32",
        minPacks: "",
        leadDays: 3,
        packLabel: " 8 x 4 sheet ",
      }),
    ).toMatchObject({ packSize: "32", minPacks: null, leadDays: 3, packLabel: "8 x 4 sheet" });
    expect(ok(vendorPriceSchema, { ...price, priceMinor: 0 })).toBe(true);
    for (const bad of [
      { ...price, packSize: "0" },
      { ...price, packSize: "0.000" },
      { ...price, packSize: "1.2345" },
      { ...price, minPacks: "0" },
      { ...price, priceMinor: -1 },
      { ...price, priceMinor: 12.5 },
      { ...price, currency: "rupees" },
      { ...price, validFrom: "next month" },
      { ...price, leadDays: 400 },
      { ...price, catalogItemId: "plywood" },
    ])
      expect(ok(vendorPriceSchema, bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("stock", () => {
  it("is kept in stores that have a name", () => {
    expect(createStockLocationSchema.parse({ name: " Main store " })).toEqual({ name: "Main store" });
    expect(ok(createStockLocationSchema, { name: "" })).toBe(false);
    expect(ok(updateStockLocationSchema, { active: false })).toBe(true);
    expect(ok(updateStockLocationSchema, { name: "Godown" })).toBe(true);
    expect(ok(updateStockLocationSchema, {})).toBe(false);
  });

  it("moves by a quantity of more than nothing, in one place", () => {
    const counted = { kind: "opening", locationId: PLACE, catalogItemId: ITEM, quantity: "40" };
    expect(ok(stockMovementSchema, counted)).toBe(true);
    expect(ok(stockMovementSchema, { ...counted, locationId: undefined, siteOfProjectId: PROJECT })).toBe(
      true,
    );
    expect(ok(stockMovementSchema, { ...counted, quantity: "12.125", movedOn: "2026-10-10", note: "" })).toBe(
      true,
    );
    for (const bad of [
      { ...counted, quantity: "0" },
      { ...counted, quantity: "-5" },
      { ...counted, quantity: "1.2345" },
      { ...counted, locationId: undefined }, // no place
      { ...counted, siteOfProjectId: PROJECT }, // two places
      { ...counted, kind: "receipt" }, // not recorded by hand
      { ...counted, movedOn: "yesterday" },
    ])
      expect(ok(stockMovementSchema, bad), JSON.stringify(bad)).toBe(false);
  });

  it("names the project for an issue or a return, and the way for a correction, and only then", () => {
    const base = { locationId: PLACE, catalogItemId: ITEM, quantity: "5" };
    expect(ok(stockMovementSchema, { ...base, kind: "issue", projectId: PROJECT })).toBe(true);
    expect(ok(stockMovementSchema, { ...base, kind: "return", projectId: PROJECT })).toBe(true);
    expect(ok(stockMovementSchema, { ...base, kind: "issue" })).toBe(false);
    expect(ok(stockMovementSchema, { ...base, kind: "opening", projectId: PROJECT })).toBe(false);
    expect(ok(stockMovementSchema, { ...base, kind: "adjustment", direction: "out" })).toBe(true);
    expect(ok(stockMovementSchema, { ...base, kind: "adjustment", direction: "in" })).toBe(true);
    expect(ok(stockMovementSchema, { ...base, kind: "adjustment" })).toBe(false);
    expect(ok(stockMovementSchema, { ...base, kind: "opening", direction: "in" })).toBe(false);
    expect(
      ok(stockMovementSchema, { ...base, kind: "adjustment", direction: "out", projectId: PROJECT }),
    ).toBe(false);
  });

  it("is moved from one place to another place, or to a project's site", () => {
    const move = { fromLocationId: PLACE, catalogItemId: ITEM, quantity: "9.5" };
    expect(ok(stockTransferSchema, { ...move, toLocationId: ITEM })).toBe(true);
    expect(ok(stockTransferSchema, { ...move, toSiteOfProjectId: PROJECT })).toBe(true);
    expect(ok(stockTransferSchema, move)).toBe(false);
    expect(ok(stockTransferSchema, { ...move, toLocationId: ITEM, toSiteOfProjectId: PROJECT })).toBe(false);
    expect(ok(stockTransferSchema, { ...move, toLocationId: PLACE })).toBe(false);
    expect(ok(stockTransferSchema, { ...move, toLocationId: ITEM, quantity: "0" })).toBe(false);
  });

  it("has a low-stock level of nothing or more, or none", () => {
    expect(reorderLevelSchema.parse({ level: " 25.5 " })).toEqual({ level: "25.5" });
    expect(ok(reorderLevelSchema, { level: "0" })).toBe(true);
    expect(ok(reorderLevelSchema, { level: null })).toBe(true);
    expect(ok(reorderLevelSchema, { level: "-1" })).toBe(false);
    expect(ok(reorderLevelSchema, { level: "many" })).toBe(false);
    expect(ok(reorderLevelSchema, {})).toBe(false);
  });
});
