import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCatalogItem,
  createPriceList,
  deleteCatalogItem,
  deletePriceList,
  findCatalogItems,
  findPriceLists,
  priceListItems,
  ratesOn,
  removePrice,
  setPrice,
  updateCatalogItem,
  updatePriceList,
  type CatalogItemRow,
  type PriceListRow,
} from "../src/catalogue.js";
import { createDb } from "../src/client.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();

const base = {
  category: "module",
  pricing: "area",
  unit: "sqft",
  tags: [] as string[],
  active: true,
} as const;
const add = async (
  name: string,
  over: Record<string, unknown> = {},
  tenant = T1,
): Promise<CatalogItemRow> => {
  const made = await db.withTenant(tenant, (tx) =>
    createCatalogItem(tx, { tenantId: tenant, userId: null, item: { ...base, name, ...over } }),
  );
  if (typeof made === "string") throw new Error(made);
  return made;
};
const list = async (name: string, over: Record<string, unknown> = {}, tenant = T1): Promise<PriceListRow> => {
  const made = await db.withTenant(tenant, (tx) =>
    createPriceList(tx, {
      tenantId: tenant,
      userId: null,
      list: { name, currency: "INR", validFrom: "2026-01-01", active: true, ...over },
    }),
  );
  if (typeof made === "string") throw new Error(made);
  return made;
};
const names = (filter: Parameters<typeof findCatalogItems>[1], tenant = T1) =>
  db.withTenant(tenant, async (tx) => (await findCatalogItems(tx, filter)).map((i) => i.name));

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `cat-a-${tag}`],
    [T2, `cat-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','ft','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("catalogue items", () => {
  it("keeps items in name order, finds them by word, category and state, and pages", async () => {
    const wardrobe = await add("Wardrobe", { code: "WR-01", tags: ["wood"], taxCode: "9403" });
    await add("loft");
    await add("Base unit", { description: "Kitchen floor module in BWP ply" });
    await add("Granite - mid variant", { category: "service", tags: ["granite"] });
    await add("Old hinge", { category: "hardware", pricing: "unit", unit: "no", active: false });
    await add("Other workspace item", {}, T2);

    expect(wardrobe).toMatchObject({
      code: "WR-01",
      category: "module",
      pricing: "area",
      unit: "sqft",
      measure: null,
      formula: null,
      taxCode: "9403",
      tags: ["wood"],
      active: true,
    });
    expect(await names({})).toEqual(["Base unit", "Granite - mid variant", "loft", "Old hinge", "Wardrobe"]);
    expect(await names({ activeOnly: true })).not.toContain("Old hinge");
    expect(await names({ category: "service" })).toEqual(["Granite - mid variant"]);
    expect(await names({ q: "kitch" })).toEqual(["Base unit"]); // a word of the description
    expect(await names({ q: "wr-01" })).toEqual(["Wardrobe"]); // the code
    expect(await names({ q: "gran var" })).toEqual(["Granite - mid variant"]);
    expect(await names({ q: "!!" })).toEqual([]);
    expect(await names({}, T2)).toEqual(["Other workspace item"]);

    const first = await db.withTenant(T1, (tx) => findCatalogItems(tx, { limit: 2 }));
    const last = first.at(-1);
    expect(first.map((i) => i.name)).toEqual(["Base unit", "Granite - mid variant"]);
    expect(await names({ limit: 2, after: { name: last?.name ?? "", id: last?.id ?? "" } })).toEqual([
      "loft",
      "Old hinge",
    ]);
  });

  it("keeps a code to one item, whatever its case, per workspace", async () => {
    const dup = await db.withTenant(T1, (tx) =>
      createCatalogItem(tx, {
        tenantId: T1,
        userId: null,
        item: { ...base, name: "Copy", code: "wr-01" },
      }),
    );
    expect(dup).toBe("code_taken");
    expect((await add("Same code elsewhere", { code: "WR-01" }, T2)).code).toBe("WR-01");
  });

  it("changes an item, checking that the result still makes sense", async () => {
    const [wardrobe] = await db.withTenant(T1, (tx) => findCatalogItems(tx, { q: "wardrobe" }));
    const id = wardrobe?.id ?? "";
    const change = (changes: Record<string, unknown>, tenant = T1) =>
      db.withTenant(tenant, (tx) => updateCatalogItem(tx, { id, changes: changes }));
    expect(
      await change({ name: "Wardrobe (sliding)", measure: "W*H", tags: ["wood", "sliding"] }),
    ).toMatchObject({
      name: "Wardrobe (sliding)",
      measure: "W*H",
      tags: ["wood", "sliding"],
      code: "WR-01",
    });
    // Leaving the tags out leaves them alone.
    expect(await change({ description: "Two doors" })).toMatchObject({
      tags: ["wood", "sliding"],
      description: "Two doors",
    });
    expect(await change({ unit: "no" })).toMatchObject({ field: "unit" });
    expect(await change({ pricing: "lump_sum", unit: "ls" })).toMatchObject({ field: "measure" });
    expect(await change({ pricing: "lump_sum", unit: "ls", measure: null })).toMatchObject({
      pricing: "lump_sum",
      measure: null,
    });
    expect(await change({ pricing: "formula", unit: "no" })).toMatchObject({ field: "formula" });
    expect(await change({ pricing: "formula", unit: "no", formula: "W*H*rate" })).toMatchObject({
      formula: "W*H*rate",
    });
    expect(await change({ pricing: "area", unit: "sqft", formula: null, code: null })).toMatchObject({
      code: null,
      formula: null,
    });
    const loft = (await db.withTenant(T1, (tx) => findCatalogItems(tx, { q: "loft" })))[0];
    await db.withTenant(T1, (tx) =>
      updateCatalogItem(tx, { id: loft?.id ?? "", changes: { code: "LF-01" } }),
    );
    expect(await change({ code: "lf-01" })).toBe("code_taken");
    expect(await change({ code: "WR-02" })).toMatchObject({ code: "WR-02" });
    expect(await change({ name: "x" }, T2)).toBe("not_found");
  });

  it("refuses rows that contradict themselves at the database too", async () => {
    await expect(
      pool.query(
        "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,'x','module','formula','no')",
        [T1],
      ),
    ).rejects.toThrow(/catalog_items_formula/);
    await expect(
      pool.query(
        "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit,measure) VALUES ($1,'x','module','unit','no','W*H')",
        [T1],
      ),
    ).rejects.toThrow(/catalog_items_measure/);
  });
});

describe("price lists and rates", () => {
  it("keeps lists with a period, a name of their own, and a known currency", async () => {
    const y2026 = await list("Rate card 2026");
    expect(y2026).toMatchObject({
      currency: "INR",
      validFrom: "2026-01-01",
      validTo: null,
      active: true,
      items: 0,
    });
    const again = await db.withTenant(T1, (tx) =>
      createPriceList(tx, {
        tenantId: T1,
        userId: null,
        list: { name: "rate CARD 2026", currency: "INR", validFrom: "2027-01-01", active: true },
      }),
    );
    expect(again).toBe("name_taken");
    const unknown = await db.withTenant(T1, (tx) =>
      createPriceList(tx, {
        tenantId: T1,
        userId: null,
        list: { name: "Moon", currency: "ZZZ", validFrom: "2026-01-01", active: true },
      }),
    );
    expect(unknown).toBe("unknown_currency");

    const change = (changes: Record<string, unknown>, tenant = T1) =>
      db.withTenant(tenant, (tx) => updatePriceList(tx, { id: y2026.id, changes: changes }));
    expect(await change({ validTo: "2026-12-31", region: "Chennai" })).toMatchObject({
      validTo: "2026-12-31",
      region: "Chennai",
    });
    expect(await change({ validFrom: "2027-01-01" })).toBe("bad_period"); // would start after it ends
    expect(await change({ validTo: null })).toMatchObject({ validTo: null });
    expect(await change({ name: "x" }, T2)).toBe("not_found");
    await list("Other workspace list", {}, T2);
    expect((await db.withTenant(T1, (tx) => findPriceLists(tx))).map((l) => l.name)).toEqual([
      "Rate card 2026",
    ]);
  });

  it("prices items in a list, shows cost only when asked, and finds the rate of a day", async () => {
    const [y2026] = await db.withTenant(T1, (tx) => findPriceLists(tx));
    const items = await db.withTenant(T1, (tx) => findCatalogItems(tx, {}));
    const loft = items.find((i) => i.name === "loft");
    const base_ = items.find((i) => i.name === "Base unit");
    if (!y2026 || !loft || !base_) throw new Error("expected data");
    const price = (
      priceListId: string,
      itemId: string,
      sellMinor: number,
      costMinor?: number | null,
      tenant = T1,
    ) =>
      db.withTenant(tenant, (tx) =>
        setPrice(tx, { tenantId: tenant, userId: null, priceListId, itemId, sellMinor, costMinor }),
      );

    expect(await price(y2026.id, loft.id, 95000, 70000)).toBe(true);
    expect(await price(y2026.id, base_.id, 165000)).toBe(true);
    expect(await price(y2026.id, loft.id, 99000)).toBe(true); // a new price; the cost on record stays
    expect(await price(y2026.id, randomUUID(), 1)).toBe(false);
    expect(await price(randomUUID(), loft.id, 1)).toBe(false);
    expect(await price(y2026.id, loft.id, 1, null, T2)).toBe(false); // another workspace cannot price it

    const page = (withCost: boolean) =>
      db.withTenant(T1, async (tx) =>
        (await priceListItems(tx, { priceListId: y2026.id, withCost })).map((r) => [
          r.item.name,
          r.sellMinor,
          r.costMinor,
        ]),
      );
    // Every item in use is listed, priced or not; one that is switched off only if it has a price here.
    expect(await page(true)).toEqual([
      ["Base unit", 165000, null],
      ["Granite - mid variant", null, null],
      ["loft", 99000, 70000],
      ["Wardrobe (sliding)", null, null],
    ]);
    expect((await page(false)).find((r) => r[0] === "loft")).toEqual(["loft", 99000, null]);
    expect((await db.withTenant(T1, (tx) => findPriceLists(tx)))[0]?.items).toBe(2);

    // A newer list for the second half of the year, and one in another currency.
    const h2 = await list("Rate card 2026 H2", { validFrom: "2026-07-01" });
    const aed = await list("Dubai", { currency: "AED" });
    await price(h2.id, loft.id, 105000);
    await price(aed.id, loft.id, 4500);
    const rate = (on: string, currency = "INR", withCost = true) =>
      db.withTenant(
        T1,
        async (tx) => (await ratesOn(tx, { currency, on, itemId: loft.id, withCost }))[0] ?? null,
      );
    expect(await rate("2026-03-15")).toMatchObject({
      priceListName: "Rate card 2026",
      sellMinor: 99000,
      costMinor: 70000,
    });
    expect(await rate("2026-07-01")).toMatchObject({
      priceListName: "Rate card 2026 H2",
      sellMinor: 105000,
      costMinor: null,
    });
    expect(await rate("2025-12-31")).toBeNull(); // before any list
    expect(await rate("2026-03-15", "AED")).toMatchObject({ sellMinor: 4500 });
    expect((await rate("2026-03-15", "INR", false))?.costMinor).toBeNull();
    // A list that is switched off, or has ended, no longer gives rates.
    await db.withTenant(T1, (tx) => updatePriceList(tx, { id: h2.id, changes: { active: false } }));
    expect((await rate("2026-08-01"))?.priceListName).toBe("Rate card 2026");
    await db.withTenant(T1, (tx) =>
      updatePriceList(tx, { id: y2026.id, changes: { validTo: "2026-06-30" } }),
    );
    expect(await rate("2026-08-01")).toBeNull();
    const all = await db.withTenant(T1, (tx) =>
      ratesOn(tx, { currency: "INR", on: "2026-03-15", withCost: false }),
    );
    expect(all.map((r) => r.sellMinor).sort()).toEqual([165000, 99000]);
    await expect(
      db.withTenant(T1, (tx) => ratesOn(tx, { currency: "inr", on: "2026-03-15", withCost: false })),
    ).rejects.toThrow(/currency/);
    await expect(
      db.withTenant(T1, (tx) => ratesOn(tx, { currency: "INR", on: "15 March", withCost: false })),
    ).rejects.toThrow(/YYYY-MM-DD/);

    expect(
      await db.withTenant(T1, (tx) => removePrice(tx, { priceListId: y2026.id, itemId: base_.id })),
    ).toBe(true);
    expect(
      await db.withTenant(T1, (tx) => removePrice(tx, { priceListId: y2026.id, itemId: base_.id })),
    ).toBe(false);
    // Deleting an item or a list takes its prices with it.
    expect(await db.withTenant(T2, (tx) => deleteCatalogItem(tx, loft.id))).toBe(false);
    expect(await db.withTenant(T1, (tx) => deleteCatalogItem(tx, loft.id))).toBe(true);
    expect((await db.withTenant(T1, (tx) => findPriceLists(tx))).map((l) => [l.name, l.items])).toEqual([
      ["Rate card 2026 H2", 0],
      ["Dubai", 0],
      ["Rate card 2026", 0],
    ]);
    expect(await db.withTenant(T1, (tx) => deletePriceList(tx, aed.id))).toBe(true);
    expect(await db.withTenant(T1, (tx) => deletePriceList(tx, aed.id))).toBe(false);
  });
});
