import { describe, expect, it } from "vitest";
import {
  cancelPurchaseOrderSchema,
  closePurchaseOrderSchema,
  createStockLocationSchema,
  createVendorSchema,
  DEFAULT_PURCHASING_SETTINGS,
  defaultApprovalLimit,
  goodsReceiptSchema,
  goodsReturnSchema,
  purchaseOrderSchema,
  purchasingSettingsFrom,
  purchasingSettingsSchema,
  recipeSchema,
  reorderLevelSchema,
  returnPurchaseOrderSchema,
  rfqAnswerSchema,
  rfqSchema,
  rfqVendorSchema,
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

describe("recipes", () => {
  it("say how much of each material one unit uses, once per material", () => {
    expect(recipeSchema.parse({ materials: [{ materialId: ITEM, perUnit: " 0.045 " }] })).toEqual({
      materials: [{ materialId: ITEM, perUnit: "0.045", wastagePercent: "0" }],
    });
    expect(ok(recipeSchema, { materials: [] })).toBe(true);
    expect(ok(recipeSchema, { materials: [{ materialId: ITEM, perUnit: "1", wastagePercent: "100" }] })).toBe(
      true,
    );
    for (const bad of [
      { materials: [{ materialId: ITEM, perUnit: "0" }] },
      { materials: [{ materialId: ITEM, perUnit: "0.00001" }] },
      { materials: [{ materialId: ITEM, perUnit: "1", wastagePercent: "100.01" }] },
      {
        materials: [
          { materialId: ITEM, perUnit: "1" },
          { materialId: ITEM, perUnit: "2" },
        ],
      },
      { materials: [{ materialId: "plywood", perUnit: "1" }] },
      {},
    ])
      expect(ok(recipeSchema, bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("buying settings", () => {
  it("have prefixes and a limit, with the country's limit when none is set", () => {
    expect(ok(purchasingSettingsSchema, DEFAULT_PURCHASING_SETTINGS)).toBe(true);
    expect(
      ok(purchasingSettingsSchema, {
        prefixes: { purchase_order: "BPO", goods_receipt: "GRN" },
        approvalLimit: "40000.50",
      }),
    ).toBe(true);
    expect(
      ok(purchasingSettingsSchema, {
        prefixes: { purchase_order: "TOO-LONG", goods_receipt: "GRN" },
        approvalLimit: null,
      }),
    ).toBe(false);
    expect(
      ok(purchasingSettingsSchema, {
        prefixes: { purchase_order: "PO", goods_receipt: "GRN" },
        approvalLimit: "a lot",
      }),
    ).toBe(false);
    expect(defaultApprovalLimit("IN")).toBe("50000");
    expect(defaultApprovalLimit("AE")).toBe("2500");
  });

  it("are read with the defaults where nothing, or something that no longer fits, is kept", () => {
    expect(purchasingSettingsFrom(undefined)).toEqual(DEFAULT_PURCHASING_SETTINGS);
    expect(purchasingSettingsFrom("nonsense")).toEqual(DEFAULT_PURCHASING_SETTINGS);
    expect(purchasingSettingsFrom({ approvalLimit: "40000" })).toEqual({
      ...DEFAULT_PURCHASING_SETTINGS,
      approvalLimit: "40000",
    });
    expect(purchasingSettingsFrom({ approvalLimit: -1 })).toEqual(DEFAULT_PURCHASING_SETTINGS);
    // Settings kept before requests for prices and production orders had prefixes of their own get the usual ones.
    const kept = { prefixes: { purchase_order: "BPO", goods_receipt: "G" }, approvalLimit: null };
    expect(purchasingSettingsFrom(kept)).toEqual({
      ...kept,
      prefixes: { ...kept.prefixes, rfq: "RFQ", production_order: "PRD" },
    });
    const whole = {
      prefixes: { purchase_order: "BPO", goods_receipt: "G", rfq: "ASK", production_order: "JOB" },
      approvalLimit: null,
    };
    expect(purchasingSettingsFrom(whole)).toEqual(whole);
    expect(ok(purchasingSettingsSchema, { ...whole, prefixes: { ...whole.prefixes, rfq: "TOO-LONG" } })).toBe(
      false,
    );
  });
});

describe("purchase orders", () => {
  const line = { catalogItemId: ITEM, packs: "12", priceMinor: 240000 };

  it("name a vendor and have lines of packs at a price", () => {
    expect(purchaseOrderSchema.parse({ vendorId: PLACE, lines: [line] })).toEqual({
      vendorId: PLACE,
      taxTreatment: "same_state",
      lines: [{ ...line, packSize: "1" }],
    });
    expect(
      purchaseOrderSchema.parse({
        vendorId: PLACE,
        projectId: PROJECT,
        deliverToSiteOfProjectId: PROJECT,
        taxTreatment: "other_state",
        expectedOn: "2026-10-17",
        notes: " ",
        lines: [{ ...line, packSize: "32", packLabel: "", taxRate: "12", vendorCode: " SP-18 " }],
      }),
    ).toMatchObject({ notes: null, lines: [{ packLabel: null, taxRate: "12", vendorCode: "SP-18" }] });
    for (const bad of [
      { vendorId: PLACE, lines: [] },
      { lines: [line] },
      { vendorId: PLACE, lines: [{ ...line, packs: "0" }] },
      { vendorId: PLACE, lines: [{ ...line, priceMinor: -1 }] },
      { vendorId: PLACE, lines: [{ ...line, taxRate: "101" }] },
      { vendorId: PLACE, lines: [{ ...line, packSize: "0" }] },
      { vendorId: PLACE, lines: [line], taxTreatment: "half" },
      { vendorId: PLACE, lines: [line], expectedOn: "soon" },
      // Two places to deliver to.
      { vendorId: PLACE, lines: [line], deliverToLocationId: PLACE, deliverToSiteOfProjectId: PROJECT },
    ])
      expect(ok(purchaseOrderSchema, bad), JSON.stringify(bad)).toBe(false);
  });

  it("are sent back, cancelled and closed with a reason", () => {
    expect(ok(returnPurchaseOrderSchema, { note: "Ask for a better price" })).toBe(true);
    expect(ok(returnPurchaseOrderSchema, { note: " " })).toBe(false);
    expect(ok(cancelPurchaseOrderSchema, { reason: "Ordered by phone" })).toBe(true);
    expect(ok(cancelPurchaseOrderSchema, {})).toBe(false);
    expect(ok(closePurchaseOrderSchema, { reason: "No more of this batch" })).toBe(true);
    expect(ok(closePurchaseOrderSchema, { reason: "" })).toBe(false);
  });

  it("are received and returned by the packs of their lines, each line once, in one place", () => {
    const lines = [{ lineId: ITEM, packs: "5" }];
    expect(ok(goodsReceiptSchema, { lines })).toBe(true);
    expect(
      goodsReceiptSchema.parse({
        lines,
        locationId: PLACE,
        receivedOn: "2026-10-10",
        vendorBillNumber: " SB/101 ",
        note: "",
      }),
    ).toMatchObject({ vendorBillNumber: "SB/101", note: null });
    expect(ok(goodsReceiptSchema, { lines, siteOfProjectId: PROJECT, vendorBillDate: null })).toBe(true);
    for (const bad of [
      { lines: [] },
      { lines: [{ lineId: ITEM, packs: "0" }] },
      { lines: [...lines, ...lines] },
      { lines, locationId: PLACE, siteOfProjectId: PROJECT },
      { lines, receivedOn: "today" },
    ])
      expect(ok(goodsReceiptSchema, bad), JSON.stringify(bad)).toBe(false);
    expect(ok(goodsReturnSchema, { lines, locationId: PLACE, reason: "Damaged" })).toBe(true);
    expect(ok(goodsReturnSchema, { lines, locationId: PLACE })).toBe(false);
    expect(ok(goodsReturnSchema, { lines, reason: "Damaged" })).toBe(false);
    expect(ok(goodsReturnSchema, { lines: [...lines, ...lines], locationId: PLACE, reason: "Damaged" })).toBe(
      false,
    );
  });
});

describe("requests for prices", () => {
  const line = { catalogItemId: ITEM, quantity: "20" };

  it("list what is needed, and may name a project, a date and the vendors that are asked", () => {
    expect(rfqSchema.parse({ lines: [line] })).toEqual({ lines: [line], vendorIds: [] });
    expect(
      rfqSchema.parse({
        projectId: PROJECT,
        neededBy: "2026-11-15",
        notes: "  For the kitchen  ",
        lines: [line, { catalogItemId: PLACE, quantity: "2.5" }],
        vendorIds: [PLACE, PROJECT],
      }),
    ).toMatchObject({ projectId: PROJECT, neededBy: "2026-11-15", notes: "For the kitchen" });
    expect(rfqSchema.parse({ lines: [line], notes: " " }).notes).toBeNull();
    for (const bad of [
      {},
      { lines: [] },
      { lines: [{ ...line, quantity: "0" }] },
      { lines: [{ ...line, quantity: "1.2345" }] },
      { lines: [{ ...line, price: 1 }] },
      { lines: [line], neededBy: "soon" },
      { lines: [line], vendorIds: [PLACE, PLACE] },
      { lines: [line], vendorIds: ["x"] },
      { lines: Array.from({ length: 51 }, () => line) },
      {
        lines: [line],
        vendorIds: Array.from({ length: 11 }, (_, i) => `${PLACE.slice(0, -2)}${String(10 + i)}`),
      },
      { lines: [line], more: true },
    ])
      expect(ok(rfqSchema, bad), JSON.stringify(bad)).toBe(false);
    expect(ok(rfqVendorSchema, { vendorId: PLACE })).toBe(true);
    expect(ok(rfqVendorSchema, { vendorId: "x" })).toBe(false);
    expect(ok(rfqVendorSchema, {})).toBe(false);
  });

  it("are answered with the price of a pack for some lines, or declined", () => {
    expect(rfqAnswerSchema.parse({ offers: [{ lineId: ITEM, priceMinor: 240000 }] })).toEqual({
      declined: false,
      offers: [{ lineId: ITEM, priceMinor: 240000, packSize: "1" }],
    });
    expect(
      rfqAnswerSchema.parse({
        answeredOn: "2026-10-08",
        leadDays: 4,
        note: " Delivery included ",
        offers: [{ lineId: ITEM, priceMinor: 125000, packSize: "50", packLabel: "Box of 50" }],
      }),
    ).toMatchObject({ leadDays: 4, note: "Delivery included", offers: [{ packSize: "50" }] });
    expect(rfqAnswerSchema.parse({ declined: true, note: "Out of stock" })).toEqual({
      declined: true,
      note: "Out of stock",
      offers: [],
    });
    for (const bad of [
      {},
      { offers: [] },
      { declined: true, offers: [{ lineId: ITEM, priceMinor: 1 }] },
      { offers: [{ lineId: ITEM, priceMinor: -1 }] },
      { offers: [{ lineId: ITEM, priceMinor: 1.5 }] },
      { offers: [{ lineId: ITEM, priceMinor: 1, packSize: "0" }] },
      { offers: [{ lineId: "x", priceMinor: 1 }] },
      {
        offers: [
          { lineId: ITEM, priceMinor: 1 },
          { lineId: ITEM, priceMinor: 2 },
        ],
      },
      { offers: [{ lineId: ITEM, priceMinor: 1 }], leadDays: 366 },
      { offers: [{ lineId: ITEM, priceMinor: 1 }], answeredOn: "yesterday" },
    ])
      expect(ok(rfqAnswerSchema, bad), JSON.stringify(bad)).toBe(false);
  });
});
