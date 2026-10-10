import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  createVendor,
  deleteVendor,
  deleteVendorPrice,
  findVendorPrices,
  findVendors,
  saveVendorPrice,
  updateVendor,
} from "../src/vendors.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
const tag = randomUUID().slice(0, 6);
let plywood = "";
let hinge = "";

const make = (name: string, over: Record<string, unknown> = {}, tenant = T1) =>
  db.withTenant(tenant, (tx) =>
    createVendor(tx, { tenantId: tenant, userId: null, vendor: { name, active: true, ...over } }),
  );
const price = (vendorId: string, over: Record<string, unknown> = {}, tenant = T1) =>
  db.withTenant(tenant, (tx) =>
    saveVendorPrice(tx, {
      tenantId: tenant,
      userId: null,
      vendorId,
      price: {
        catalogItemId: plywood,
        currency: "INR",
        priceMinor: 240000,
        packSize: "32",
        validFrom: "2026-04-01",
        ...over,
      },
    }),
  );

beforeAll(async () => {
  for (const [id, slug] of [
    [T1, `ven-a-${tag}`],
    [T2, `ven-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','ft','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
  const item = async (name: string, category: string, pricing: string, unit: string): Promise<string> =>
    (
      await pool.query(
        "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,$2,$3,$4,$5) RETURNING id",
        [T1, name, category, pricing, unit],
      )
    ).rows[0].id as string;
  plywood = await item("Plywood 18 mm", "material", "area", "sqft");
  hinge = await item("Soft-close hinge", "hardware", "unit", "no");
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("vendors", () => {
  let sharon = "";
  let hettich = "";

  it("are kept with their details, and found by words of their name, code, contact or city", async () => {
    const made = await make("Sharon Ply Mart", {
      code: "SPM",
      contactName: "Ravi",
      phone: "+91 98840 11111",
      email: "sales@sharon.example",
      address: "12, Timber Street",
      city: "Chennai",
      region: "Tamil Nadu",
      country: "IN",
      taxNumber: "33AAACS1234A1Z5",
      paymentTerms: "30 days",
      notes: "Delivers on Tuesdays",
    });
    if (typeof made === "string") throw new Error(made);
    sharon = made.id;
    expect(made).toMatchObject({
      code: "SPM",
      name: "Sharon Ply Mart",
      contactName: "Ravi",
      city: "Chennai",
      region: "Tamil Nadu",
      country: "IN",
      taxNumber: "33AAACS1234A1Z5",
      paymentTerms: "30 days",
      active: true,
    });
    const other = await make("Hettich Dealer", { city: "Coimbatore", active: false });
    if (typeof other === "string") throw new Error(other);
    hettich = other.id;
    const names = async (filter: Parameters<typeof findVendors>[1]) =>
      (await db.withTenant(T1, (tx) => findVendors(tx, filter))).map((v) => v.name);
    expect(await names({})).toEqual(["Hettich Dealer", "Sharon Ply Mart"]);
    expect(await names({ activeOnly: true })).toEqual(["Sharon Ply Mart"]);
    expect(await names({ q: "shar" })).toEqual(["Sharon Ply Mart"]);
    expect(await names({ q: "spm" })).toEqual(["Sharon Ply Mart"]);
    expect(await names({ q: "ravi" })).toEqual(["Sharon Ply Mart"]);
    expect(await names({ q: "coimb" })).toEqual(["Hettich Dealer"]);
    expect(await names({ q: "nobody" })).toEqual([]);
    expect(await names({ q: "'; DROP" })).toEqual([]);
  });

  it("have a name and a code of their own in a workspace; another workspace is free to use them", async () => {
    expect(await make("sharon ply mart")).toBe("name_taken");
    expect(await make("Another", { code: "spm" })).toBe("code_taken");
    const elsewhere = await make("Sharon Ply Mart", { code: "SPM" }, T2);
    expect(typeof elsewhere).toBe("object");
    expect(await db.withTenant(T2, (tx) => findVendors(tx, { id: sharon }))).toEqual([]);
    expect(await db.withTenant(T2, (tx) => updateVendor(tx, sharon, { name: "Mine" }))).toBeNull();
    expect(await db.withTenant(T2, (tx) => deleteVendor(tx, sharon))).toBe(false);
  });

  it("are changed field by field; a field given as nothing is cleared", async () => {
    const changed = await db.withTenant(T1, (tx) =>
      updateVendor(tx, sharon, { contactName: "Ravi Kumar", notes: null, active: false }),
    );
    expect(changed).toMatchObject({ contactName: "Ravi Kumar", notes: null, active: false, city: "Chennai" });
    expect(await db.withTenant(T1, (tx) => updateVendor(tx, sharon, { name: "Hettich Dealer" }))).toBe(
      "name_taken",
    );
    // Its own name and code again are no clash.
    expect(
      await db.withTenant(T1, (tx) => updateVendor(tx, sharon, { name: "Sharon Ply Mart", code: "SPM" })),
    ).toMatchObject({ name: "Sharon Ply Mart" });
    expect(await db.withTenant(T1, (tx) => updateVendor(tx, randomUUID(), { name: "Nobody" }))).toBeNull();
  });

  it("charge for an item by the pack from a day on; the newest price that has started is the current one", async () => {
    expect(await price(sharon, { packLabel: "8 x 4 sheet", leadDays: 3, minPacks: "5" })).toHaveProperty(
      "id",
    );
    expect(await price(sharon, { priceMinor: 256000, validFrom: "2026-10-01" })).toHaveProperty("id");
    expect(await price(sharon, { priceMinor: 270000, validFrom: "2027-01-01" })).toHaveProperty("id");
    expect(
      await price(hettich, {
        catalogItemId: hinge,
        priceMinor: 125000,
        packSize: "50",
        packLabel: "Box of 50",
        vendorCode: "HT-9955",
      }),
    ).toHaveProperty("id");
    const of = (on: string) => db.withTenant(T1, (tx) => findVendorPrices(tx, { vendorId: sharon, on }));
    expect((await of("2026-10-10")).map((p) => [p.validFrom, p.priceMinor, p.current])).toEqual([
      ["2027-01-01", 270000, false],
      ["2026-10-01", 256000, true],
      ["2026-04-01", 240000, false],
    ]);
    expect((await of("2026-05-01")).filter((p) => p.current).map((p) => p.priceMinor)).toEqual([240000]);
    // Before the first price starts, none holds.
    expect((await of("2026-01-01")).some((p) => p.current)).toBe(false);
    const [first] = (await of("2026-10-10")).slice(-1);
    expect(first).toMatchObject({
      vendorName: "Sharon Ply Mart",
      itemName: "Plywood 18 mm",
      itemCategory: "material",
      itemUnit: "sqft",
      currency: "INR",
      packSize: "32",
      packLabel: "8 x 4 sheet",
      minPacks: "5",
      leadDays: 3,
    });
    // The same vendor, item and day again replaces what was written.
    await price(sharon, { priceMinor: 255000, packSize: "32.5", validFrom: "2026-10-01" });
    const now = (await of("2026-10-10")).find((p) => p.current);
    expect(now).toMatchObject({ priceMinor: 255000, packSize: "32.5" });
    expect(await of("2026-10-10")).toHaveLength(3);
  });

  it("are compared for an item, by what holds on a day", async () => {
    await price(hettich, { priceMinor: 250000, validFrom: "2026-09-01" });
    const offers = await db.withTenant(T1, (tx) =>
      findVendorPrices(tx, { catalogItemId: plywood, on: "2026-10-10", currentOnly: true }),
    );
    expect(offers.map((p) => [p.vendorName, p.priceMinor, p.vendorActive])).toEqual([
      ["Hettich Dealer", 250000, false],
      ["Sharon Ply Mart", 255000, false],
    ]);
    expect(
      await db.withTenant(T2, (tx) => findVendorPrices(tx, { catalogItemId: plywood, on: "2026-10-10" })),
    ).toEqual([]);
    await expect(
      db.withTenant(T1, (tx) => findVendorPrices(tx, { vendorId: sharon, on: "today" })),
    ).rejects.toThrow(/not a date/);
  });

  it("need a vendor and an item of the same workspace, and a pack of more than nothing", async () => {
    expect(await price(randomUUID())).toBe("no_vendor");
    expect(await price(sharon, { catalogItemId: randomUUID() })).toBe("no_item");
    expect(await price(sharon, { currency: "XXQ", validFrom: "2026-11-01" })).toBe("no_currency");
    const [theirs] = await db.withTenant(T2, (tx) => findVendors(tx, {}));
    // The other workspace's vendor cannot be given this workspace's item.
    expect(await price(theirs?.id ?? "", {}, T2)).toBe("no_item");
    await expect(price(sharon, { packSize: "0", validFrom: "2026-11-01" })).rejects.toThrow();
  });

  it("lose a price, or go with all their prices", async () => {
    const [newest] = await db.withTenant(T1, (tx) =>
      findVendorPrices(tx, { vendorId: sharon, on: "2026-10-10" }),
    );
    expect(
      await db.withTenant(T1, (tx) => deleteVendorPrice(tx, { vendorId: hettich, id: newest?.id ?? "" })),
    ).toBe(false);
    expect(
      await db.withTenant(T2, (tx) => deleteVendorPrice(tx, { vendorId: sharon, id: newest?.id ?? "" })),
    ).toBe(false);
    expect(
      await db.withTenant(T1, (tx) => deleteVendorPrice(tx, { vendorId: sharon, id: newest?.id ?? "" })),
    ).toBe(true);
    expect(
      await db.withTenant(T1, (tx) => findVendorPrices(tx, { vendorId: sharon, on: "2026-10-10" })),
    ).toHaveLength(2);
    expect(await db.withTenant(T1, (tx) => deleteVendor(tx, sharon))).toBe(true);
    expect(
      await db.withTenant(T1, (tx) => findVendorPrices(tx, { vendorId: sharon, on: "2026-10-10" })),
    ).toEqual([]);
    expect(await db.withTenant(T1, (tx) => deleteVendor(tx, sharon))).toBe(false);
  });
});
