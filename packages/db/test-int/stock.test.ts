import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  createStore,
  ensureSite,
  findStockLocations,
  findStockMovements,
  recordStockMovement,
  setReorderLevel,
  stockOnHand,
  stockTotals,
  transferStock,
  updateStockLocation,
} from "../src/stock.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
const tag = randomUUID().slice(0, 6);
let project = "";
let plywood = "";
let hinge = "";
let store = "";
let site = "";

const move = (
  kind: Parameters<typeof recordStockMovement>[1]["kind"],
  quantity: string,
  over: Partial<Parameters<typeof recordStockMovement>[1]> = {},
  tenant = T1,
) =>
  db.withTenant(tenant, (tx) =>
    recordStockMovement(tx, {
      tenantId: tenant,
      userId: null,
      locationId: store,
      catalogItemId: plywood,
      kind,
      quantity,
      movedOn: "2026-10-10",
      ...over,
    }),
  );
const onHand = async (filter: Parameters<typeof stockOnHand>[1] = {}) =>
  (await db.withTenant(T1, (tx) => stockOnHand(tx, filter))).map((r) => [
    r.itemName,
    r.locationName,
    r.quantity,
  ]);

beforeAll(async () => {
  for (const [id, slug] of [
    [T1, `stk-a-${tag}`],
    [T2, `stk-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','ft','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
  const one = async (sql: string, params: unknown[]): Promise<string> =>
    (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
  const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Sangeetha')", [T1]);
  project = await one("INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,'216/4',$2)", [
    T1,
    client,
  ]);
  plywood = await one(
    "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,'Plywood 18 mm','material','unit','sheet')",
    [T1],
  );
  hinge = await one(
    "INSERT INTO app.catalog_items(tenant_id,name,category,pricing,unit) VALUES ($1,'Soft-close hinge','hardware','unit','no')",
    [T1],
  );
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("places for stock", () => {
  it("are stores with a name of their own, and the sites of projects, made when first used", async () => {
    const made = await db.withTenant(T1, (tx) =>
      createStore(tx, { tenantId: T1, userId: null, name: "Main store" }),
    );
    if (typeof made === "string") throw new Error(made);
    store = made.id;
    expect(made).toMatchObject({ name: "Main store", kind: "store", projectId: null, active: true });
    expect(
      await db.withTenant(T1, (tx) => createStore(tx, { tenantId: T1, userId: null, name: "main STORE" })),
    ).toBe("name_taken");
    site =
      (await db.withTenant(T1, (tx) => ensureSite(tx, { tenantId: T1, userId: null, projectId: project }))) ??
      "";
    expect(site).not.toBe("");
    // Asked for again, it is the same place.
    expect(
      await db.withTenant(T1, (tx) => ensureSite(tx, { tenantId: T1, userId: null, projectId: project })),
    ).toBe(site);
    expect(
      await db.withTenant(T1, (tx) =>
        ensureSite(tx, { tenantId: T1, userId: null, projectId: randomUUID() }),
      ),
    ).toBeNull();
    // A site is called by its project's name as it is now.
    await pool.query("UPDATE app.projects SET name='216/4, Golden opulence' WHERE id=$1", [project]);
    expect((await db.withTenant(T1, (tx) => findStockLocations(tx))).map((l) => [l.kind, l.name])).toEqual([
      ["store", "Main store"],
      ["site", "216/4, Golden opulence"],
    ]);
    expect(await db.withTenant(T2, (tx) => findStockLocations(tx))).toEqual([]);
    // The other workspace is free to call its store the same, and cannot use this workspace's project.
    expect(
      typeof (await db.withTenant(T2, (tx) =>
        createStore(tx, { tenantId: T2, userId: null, name: "Main store" }),
      )),
    ).toBe("object");
    expect(
      await db.withTenant(T2, (tx) => ensureSite(tx, { tenantId: T2, userId: null, projectId: project })),
    ).toBeNull();
  });

  it("are renamed and switched off; a site has no name of its own", async () => {
    const second = await db.withTenant(T1, (tx) =>
      createStore(tx, { tenantId: T1, userId: null, name: "Godown" }),
    );
    if (typeof second === "string") throw new Error(second);
    expect(await db.withTenant(T1, (tx) => updateStockLocation(tx, second.id, { name: "Main store" }))).toBe(
      "name_taken",
    );
    expect(
      await db.withTenant(T1, (tx) =>
        updateStockLocation(tx, second.id, { name: "Old godown", active: false }),
      ),
    ).toMatchObject({ name: "Old godown", active: false });
    expect(await db.withTenant(T1, (tx) => updateStockLocation(tx, site, { name: "Mine" }))).toBe(
      "site_has_no_name",
    );
    expect(
      await db.withTenant(T1, (tx) => updateStockLocation(tx, randomUUID(), { active: false })),
    ).toBeNull();
    expect(await db.withTenant(T2, (tx) => updateStockLocation(tx, store, { active: false }))).toBeNull();
    expect(
      (await db.withTenant(T1, (tx) => findStockLocations(tx, { activeOnly: true }))).map((l) => l.name),
    ).toEqual(["Main store", "216/4, Golden opulence"]);
    // Nothing moves into or out of a place that is switched off.
    expect(await move("opening", "5", { locationId: second.id })).toBe("location_off");
  });
});

describe("the stock ledger", () => {
  it("adds up what came in and went out, place by place, exactly", async () => {
    expect(await move("opening", "40")).toHaveProperty("id");
    expect(await move("opening", "250", { catalogItemId: hinge })).toHaveProperty("id");
    expect(await move("issue", "-12.5", { projectId: project, note: "Wardrobes" })).toHaveProperty("id");
    expect(await move("return", "2.125", { projectId: project })).toHaveProperty("id");
    expect(await move("adjustment", "-0.625", { note: "Damaged in the store" })).toHaveProperty("id");
    expect(await onHand()).toEqual([
      ["Plywood 18 mm", "Main store", "29"],
      ["Soft-close hinge", "Main store", "250"],
    ]);
    expect(await onHand({ q: "hinge" })).toEqual([["Soft-close hinge", "Main store", "250"]]);
    expect(await onHand({ catalogItemId: plywood, locationId: store })).toEqual([
      ["Plywood 18 mm", "Main store", "29"],
    ]);
    expect(await db.withTenant(T2, (tx) => stockOnHand(tx))).toEqual([]);
  });

  it("refuses to take a place below nothing, and anything that is not there", async () => {
    expect(await move("issue", "-29.001", { projectId: project })).toBe("not_enough");
    expect(await move("adjustment", "-300", { catalogItemId: hinge })).toBe("not_enough");
    expect(await move("issue", "-1", { catalogItemId: hinge, locationId: site, projectId: project })).toBe(
      "not_enough",
    );
    expect(await move("opening", "1", { locationId: randomUUID() })).toBe("no_location");
    expect(await move("opening", "1", { catalogItemId: randomUUID() })).toBe("no_item");
    expect(await move("issue", "-1", { projectId: randomUUID() })).toBe("no_project");
    // Another workspace cannot move this workspace's stock.
    expect(await move("opening", "1", {}, T2)).toBe("no_location");
    await expect(move("opening", "0")).rejects.toThrow(/not a quantity/);
    await expect(move("opening", "1.2345")).rejects.toThrow(/not a quantity/);
    await expect(move("opening", "1", { movedOn: "today" })).rejects.toThrow(/not a date/);
    // The direction belongs to the kind: an issue does not bring stock in.
    await expect(move("issue", "5", { projectId: project })).rejects.toThrow();
    expect(await onHand({ catalogItemId: plywood })).toEqual([["Plywood 18 mm", "Main store", "29"]]);
  });

  it("moves stock between places: out of one and into the other, both or neither", async () => {
    const transfer = (quantity: string, from = store, to = site) =>
      db.withTenant(T1, (tx) =>
        transferStock(tx, {
          tenantId: T1,
          userId: null,
          fromLocationId: from,
          toLocationId: to,
          catalogItemId: plywood,
          quantity,
          movedOn: "2026-10-11",
          note: "For the wardrobes",
        }),
      );
    expect(await transfer("9.5")).toHaveProperty("transferId");
    expect(await onHand({ catalogItemId: plywood })).toEqual([
      ["Plywood 18 mm", "Main store", "19.5"],
      ["Plywood 18 mm", "216/4, Golden opulence", "9.5"],
    ]);
    expect(await transfer("20")).toBe("not_enough");
    expect(await transfer("1", store, store)).toBe("same_place");
    expect(await transfer("1", store, randomUUID())).toBe("no_location");
    // Refused transfers left nothing behind.
    expect(await onHand({ catalogItemId: plywood, locationId: store })).toEqual([
      ["Plywood 18 mm", "Main store", "19.5"],
    ]);
    // All of it back: a place that holds nothing of an item is left out.
    expect(await transfer("9.5", site, store)).toHaveProperty("transferId");
    expect(await onHand({ catalogItemId: plywood })).toEqual([["Plywood 18 mm", "Main store", "29"]]);
  });

  it("keeps every movement, newest first, with where it was and for which project", async () => {
    const ledger = await db.withTenant(T1, (tx) => findStockMovements(tx, { catalogItemId: plywood }));
    expect(ledger.map((m) => [m.kind, m.quantity, m.locationName])).toEqual([
      ["transfer_in", "9.5", "Main store"],
      ["transfer_out", "-9.5", "216/4, Golden opulence"],
      ["transfer_in", "9.5", "216/4, Golden opulence"],
      ["transfer_out", "-9.5", "Main store"],
      ["adjustment", "-0.625", "Main store"],
      ["return", "2.125", "Main store"],
      ["issue", "-12.5", "Main store"],
      ["opening", "40", "Main store"],
    ]);
    expect(ledger[0]?.transferId).toBe(ledger[1]?.transferId);
    expect(ledger[0]?.transferId).not.toBe(ledger[2]?.transferId);
    expect(ledger.at(-2)).toMatchObject({
      projectId: project,
      projectName: "216/4, Golden opulence",
      note: "Wardrobes",
    });
    expect(await db.withTenant(T1, (tx) => findStockMovements(tx, { projectId: project }))).toHaveLength(2);
    expect(await db.withTenant(T1, (tx) => findStockMovements(tx, { locationId: site }))).toHaveLength(2);
    expect(await db.withTenant(T1, (tx) => findStockMovements(tx, { limit: 3 }))).toHaveLength(3);
    expect(await db.withTenant(T2, (tx) => findStockMovements(tx))).toEqual([]);
  });

  it("says what is running low once a level is set", async () => {
    const totals = async (filter: Parameters<typeof stockTotals>[1] = {}) =>
      (await db.withTenant(T1, (tx) => stockTotals(tx, filter))).map((r) => [
        r.itemName,
        r.quantity,
        r.reorderLevel,
        r.low,
      ]);
    expect(await totals()).toEqual([
      ["Plywood 18 mm", "29", null, false],
      ["Soft-close hinge", "250", null, false],
    ]);
    const level = (catalogItemId: string, value: string | null, tenant = T1) =>
      db.withTenant(tenant, (tx) =>
        setReorderLevel(tx, { tenantId: tenant, userId: null, catalogItemId, level: value }),
      );
    expect(await level(plywood, "30")).toBe(true);
    expect(await level(hinge, "100.5")).toBe(true);
    expect(await level(randomUUID(), "1")).toBe(false);
    expect(await level(plywood, "1", T2)).toBe(false);
    expect(await totals()).toEqual([
      ["Plywood 18 mm", "29", "30", true],
      ["Soft-close hinge", "250", "100.5", false],
    ]);
    expect(await totals({ lowOnly: true })).toEqual([["Plywood 18 mm", "29", "30", true]]);
    // At the level is low; above it is not. The level is replaced, then taken away.
    expect(await level(plywood, "29")).toBe(true);
    expect(await totals({ catalogItemId: plywood })).toEqual([["Plywood 18 mm", "29", "29", true]]);
    expect(await level(plywood, "28.999")).toBe(true);
    expect(await totals({ lowOnly: true })).toEqual([]);
    expect(await level(plywood, null)).toBe(true);
    expect(await totals({ q: "plywood" })).toEqual([["Plywood 18 mm", "29", null, false]]);
    expect(await db.withTenant(T2, (tx) => stockTotals(tx))).toEqual([]);
  });
});
