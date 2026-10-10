import type { CatalogCategory, QuantityUnit, StockLocationKind, StockMovementKind } from "@designos/config";
import { randomUUID } from "node:crypto";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { toPrefixQuery } from "./leads.js";

/**
 * Stock (PRD M11, Phase 5 S2). Places where materials are kept, and the ledger of every movement. What is on hand
 * is the sum of the movements, which the database adds up exactly (`numeric`); a movement that would take a place
 * below nothing is refused. A movement is never changed or removed here: a mistake is put right by another one.
 * Row-level security scopes every query to the tenant; who may see or move stock is the caller's rule.
 */
export interface StockLocationRow {
  id: string;
  /** A store's own name; a site is called by its project's name. */
  name: string;
  kind: StockLocationKind;
  projectId: string | null;
  active: boolean;
}

interface RawLocation {
  id: string;
  name: string;
  kind: string;
  project_id: string | null;
  active: boolean;
}

const toLocation = (r: RawLocation): StockLocationRow => ({
  id: r.id,
  name: r.name,
  kind: r.kind as StockLocationKind,
  projectId: r.project_id,
  active: r.active,
});

/** "32.000" as "32", "2.500" as "2.5", "-4.000" as "-4": a quantity as a person writes it. */
const plain = (quantity: string): string =>
  quantity.includes(".") ? quantity.replace(/\.?0+$/, "") : quantity;

const QUANTITY = /^-?\d{1,10}(\.\d{1,3})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Places, stores first and then sites, by name. A site carries its project's name as it is now. */
export async function findStockLocations(
  tx: TenantTx,
  filter: { id?: string; activeOnly?: boolean } = {},
): Promise<StockLocationRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "location id");
    where.push(Prisma.sql`l.id = ${filter.id}::uuid`);
  }
  if (filter.activeOnly) where.push(Prisma.sql`l.active`);
  const rows = await tx.$queryRaw<RawLocation[]>`
    SELECT l.id, coalesce(p.name, l.name) AS name, l.kind, l.project_id, l.active
      FROM app.stock_locations l
      LEFT JOIN app.projects p ON p.tenant_id = l.tenant_id AND p.id = l.project_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY l.kind DESC, lower(coalesce(p.name, l.name)), l.id
     LIMIT 1000`;
  return rows.map(toLocation);
}

const storeNameTaken = async (tx: TenantTx, name: string, exceptId?: string): Promise<boolean> => {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.stock_locations WHERE kind = 'store' AND lower(name) = ${name.toLowerCase()} LIMIT 2`;
  return rows.some((r) => r.id !== exceptId);
};

/** Adds a store. */
export async function createStore(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; name: string },
): Promise<StockLocationRow | "name_taken"> {
  assertUuid(o.tenantId, "tenant id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (await storeNameTaken(tx, o.name)) return "name_taken";
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.stock_locations (tenant_id, name, kind, created_by)
    VALUES (${o.tenantId}::uuid, ${o.name}, 'store', ${o.userId}::uuid)
    RETURNING id`;
  const [made] = await findStockLocations(tx, { id: rows[0]?.id ?? "" });
  if (!made) throw new Error("createStore: nothing was written");
  return made;
}

/**
 * Renames a store, or switches a place off or on. A site has no name of its own to change. Null when the place
 * is not there.
 */
export async function updateStockLocation(
  tx: TenantTx,
  id: string,
  patch: { name?: string | undefined; active?: boolean | undefined },
): Promise<StockLocationRow | "name_taken" | "site_has_no_name" | null> {
  assertUuid(id, "location id");
  const [before] = await findStockLocations(tx, { id });
  if (!before) return null;
  if (patch.name !== undefined) {
    if (before.kind === "site") return "site_has_no_name";
    if (await storeNameTaken(tx, patch.name, id)) return "name_taken";
    await tx.$executeRaw`UPDATE app.stock_locations SET name = ${patch.name} WHERE id = ${id}::uuid`;
  }
  if (patch.active !== undefined)
    await tx.$executeRaw`UPDATE app.stock_locations SET active = ${patch.active} WHERE id = ${id}::uuid`;
  const [after] = await findStockLocations(tx, { id });
  return after ?? null;
}

/** The site of a project as a place for stock, made the first time it is asked for. Null when there is no such project. */
export async function ensureSite(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; projectId: string },
): Promise<string | null> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.projectId, "project id");
  if (o.userId) assertUuid(o.userId, "user id");
  const project = await tx.$queryRaw<{ name: string }[]>`
    SELECT name FROM app.projects WHERE id = ${o.projectId}::uuid`;
  if (!project[0]) return null;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.stock_locations (tenant_id, name, kind, project_id, created_by)
    VALUES (${o.tenantId}::uuid, ${project[0].name.slice(0, 120)}, 'site', ${o.projectId}::uuid, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, project_id) WHERE kind = 'site' DO UPDATE SET project_id = EXCLUDED.project_id
    RETURNING id`;
  return rows[0]?.id ?? null;
}

/** What is on hand of an item in a place. */
export interface StockOnHandRow {
  catalogItemId: string;
  itemName: string;
  itemCode: string | null;
  itemCategory: CatalogCategory;
  itemUnit: QuantityUnit;
  locationId: string;
  locationName: string;
  locationKind: StockLocationKind;
  /** In the item's unit, as text with up to three decimals. */
  quantity: string;
}

/** What is on hand, item by item and place by place; a place that holds nothing of an item is left out. */
export async function stockOnHand(
  tx: TenantTx,
  filter: { locationId?: string; catalogItemId?: string; q?: string } = {},
): Promise<StockOnHandRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.locationId) {
    assertUuid(filter.locationId, "location id");
    where.push(Prisma.sql`m.location_id = ${filter.locationId}::uuid`);
  }
  if (filter.catalogItemId) {
    assertUuid(filter.catalogItemId, "item id");
    where.push(Prisma.sql`m.catalog_item_id = ${filter.catalogItemId}::uuid`);
  }
  const text = filter.q?.trim();
  if (text) {
    const prefix = toPrefixQuery(text);
    where.push(prefix ? Prisma.sql`i.search @@ to_tsquery('simple', ${prefix})` : Prisma.sql`false`);
  }
  const rows = await tx.$queryRaw<
    {
      catalog_item_id: string;
      item_name: string;
      item_code: string | null;
      item_category: string;
      item_unit: string;
      location_id: string;
      location_name: string;
      location_kind: string;
      quantity: string;
    }[]
  >`
    SELECT m.catalog_item_id, i.name AS item_name, i.code AS item_code, i.category AS item_category,
           i.unit AS item_unit, m.location_id, coalesce(p.name, l.name) AS location_name,
           l.kind AS location_kind, sum(m.quantity)::text AS quantity
      FROM app.stock_movements m
      JOIN app.catalog_items i ON i.tenant_id = m.tenant_id AND i.id = m.catalog_item_id
      JOIN app.stock_locations l ON l.tenant_id = m.tenant_id AND l.id = m.location_id
      LEFT JOIN app.projects p ON p.tenant_id = l.tenant_id AND p.id = l.project_id
     WHERE ${Prisma.join(where, " AND ")}
     GROUP BY m.catalog_item_id, i.name, i.code, i.category, i.unit, m.location_id, p.name, l.name, l.kind
    HAVING sum(m.quantity) <> 0
     ORDER BY lower(i.name), m.catalog_item_id, l.kind DESC, lower(coalesce(p.name, l.name)), m.location_id
     LIMIT 2000`;
  return rows.map((r) => ({
    catalogItemId: r.catalog_item_id,
    itemName: r.item_name,
    itemCode: r.item_code,
    itemCategory: r.item_category as CatalogCategory,
    itemUnit: r.item_unit as QuantityUnit,
    locationId: r.location_id,
    locationName: r.location_name,
    locationKind: r.location_kind as StockLocationKind,
    quantity: plain(r.quantity),
  }));
}

/** An item's stock over all places together, with its low-stock level when it has one. */
export interface StockTotalRow {
  catalogItemId: string;
  itemName: string;
  itemCode: string | null;
  itemCategory: CatalogCategory;
  itemUnit: QuantityUnit;
  quantity: string;
  reorderLevel: string | null;
  /** True when a level is set and what is on hand is at or below it. */
  low: boolean;
}

/**
 * Every item that has ever moved or has a low-stock level, with what is on hand of it over all places together.
 * With `lowOnly`, only those at or below their level.
 */
export async function stockTotals(
  tx: TenantTx,
  filter: { q?: string; lowOnly?: boolean; catalogItemId?: string } = {},
): Promise<StockTotalRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`(s.quantity IS NOT NULL OR r.reorder_level IS NOT NULL)`];
  if (filter.catalogItemId) {
    assertUuid(filter.catalogItemId, "item id");
    where.push(Prisma.sql`i.id = ${filter.catalogItemId}::uuid`);
  }
  const text = filter.q?.trim();
  if (text) {
    const prefix = toPrefixQuery(text);
    where.push(prefix ? Prisma.sql`i.search @@ to_tsquery('simple', ${prefix})` : Prisma.sql`false`);
  }
  if (filter.lowOnly)
    where.push(Prisma.sql`r.reorder_level IS NOT NULL AND coalesce(s.quantity, 0) <= r.reorder_level`);
  const rows = await tx.$queryRaw<
    {
      id: string;
      name: string;
      code: string | null;
      category: string;
      unit: string;
      quantity: string;
      reorder_level: string | null;
      low: boolean;
    }[]
  >`
    SELECT i.id, i.name, i.code, i.category, i.unit, coalesce(s.quantity, 0)::text AS quantity,
           r.reorder_level::text AS reorder_level,
           (r.reorder_level IS NOT NULL AND coalesce(s.quantity, 0) <= r.reorder_level) AS low
      FROM app.catalog_items i
      LEFT JOIN (SELECT catalog_item_id, sum(quantity) AS quantity
                   FROM app.stock_movements GROUP BY catalog_item_id) s ON s.catalog_item_id = i.id
      LEFT JOIN app.stock_reorder_levels r ON r.tenant_id = i.tenant_id AND r.catalog_item_id = i.id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY lower(i.name), i.id
     LIMIT 2000`;
  return rows.map((r) => ({
    catalogItemId: r.id,
    itemName: r.name,
    itemCode: r.code,
    itemCategory: r.category as CatalogCategory,
    itemUnit: r.unit as QuantityUnit,
    quantity: plain(r.quantity),
    reorderLevel: r.reorder_level === null ? null : plain(r.reorder_level),
    low: r.low,
  }));
}

export interface StockMovementInputRow {
  tenantId: string;
  userId: string | null;
  locationId: string;
  catalogItemId: string;
  kind: StockMovementKind;
  /** Signed, as text with up to three decimals: more than nothing comes in, less goes out. */
  quantity: string;
  movedOn: string;
  projectId?: string | null;
  transferId?: string | null;
  refType?: string | null;
  refId?: string | null;
  unitCostMinor?: number | null;
  currency?: string | null;
  note?: string | null;
}

export type StockRefusal = "no_location" | "location_off" | "no_item" | "no_project" | "not_enough";

/**
 * Writes one movement. The place is taken for the transaction first, so that two movements out of it happen one
 * after the other, and a movement that would leave less than nothing of the item there is refused.
 */
export async function recordStockMovement(
  tx: TenantTx,
  o: StockMovementInputRow,
): Promise<{ id: string } | StockRefusal> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.locationId, "location id");
  assertUuid(o.catalogItemId, "item id");
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.projectId) assertUuid(o.projectId, "project id");
  if (o.transferId) assertUuid(o.transferId, "transfer id");
  if (o.refId) assertUuid(o.refId, "reference id");
  if (!QUANTITY.test(o.quantity) || Number(o.quantity) === 0)
    throw new Error("recordStockMovement: not a quantity");
  if (!DAY.test(o.movedOn)) throw new Error("recordStockMovement: not a date");
  const place = await tx.$queryRaw<{ active: boolean }[]>`
    SELECT active FROM app.stock_locations WHERE id = ${o.locationId}::uuid FOR UPDATE`;
  if (!place[0]) return "no_location";
  if (!place[0].active) return "location_off";
  const there = await tx.$queryRaw<{ item: boolean; project: boolean; enough: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM app.catalog_items WHERE id = ${o.catalogItemId}::uuid) AS item,
           (${o.projectId ?? null}::uuid IS NULL
             OR EXISTS (SELECT 1 FROM app.projects WHERE id = ${o.projectId ?? null}::uuid)) AS project,
           coalesce((SELECT sum(quantity) FROM app.stock_movements
                      WHERE location_id = ${o.locationId}::uuid AND catalog_item_id = ${o.catalogItemId}::uuid), 0)
             + ${o.quantity}::numeric >= 0 AS enough`;
  if (!there[0]?.item) return "no_item";
  if (!there[0].project) return "no_project";
  if (o.quantity.startsWith("-") && !there[0].enough) return "not_enough";
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.stock_movements (tenant_id, location_id, catalog_item_id, kind, quantity, moved_on, project_id,
                                     transfer_id, ref_type, ref_id, unit_cost_minor, currency, note, created_by)
    VALUES (${o.tenantId}::uuid, ${o.locationId}::uuid, ${o.catalogItemId}::uuid, ${o.kind},
            ${o.quantity}::numeric, ${o.movedOn}::date, ${o.projectId ?? null}::uuid,
            ${o.transferId ?? null}::uuid, ${o.refType ?? null}, ${o.refId ?? null}::uuid,
            ${o.unitCostMinor ?? null}::bigint, ${o.currency ?? null}, ${o.note ?? null}, ${o.userId}::uuid)
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("recordStockMovement: nothing was written");
  return made;
}

/**
 * Moves stock from one place to another: one movement out and one in, both or neither. The two places are taken
 * in the order of their ids, so that two transfers that cross do not wait for each other for ever.
 */
export async function transferStock(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    fromLocationId: string;
    toLocationId: string;
    catalogItemId: string;
    /** More than nothing, as text with up to three decimals. */
    quantity: string;
    movedOn: string;
    note?: string | null;
  },
): Promise<{ transferId: string } | StockRefusal | "same_place"> {
  assertUuid(o.fromLocationId, "location id");
  assertUuid(o.toLocationId, "location id");
  if (o.fromLocationId === o.toLocationId) return "same_place";
  if (!/^\d{1,10}(\.\d{1,3})?$/.test(o.quantity)) throw new Error("transferStock: not a quantity");
  const places = new Map<string, boolean>();
  for (const id of [o.fromLocationId, o.toLocationId].sort()) {
    const rows = await tx.$queryRaw<{ active: boolean }[]>`
      SELECT active FROM app.stock_locations WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows[0]) places.set(id, rows[0].active);
  }
  // Both places are looked at before anything is written, so that a refusal leaves nothing behind.
  for (const id of [o.fromLocationId, o.toLocationId]) {
    if (!places.has(id)) return "no_location";
    if (!places.get(id)) return "location_off";
  }
  const transferId = randomUUID();
  const common = {
    tenantId: o.tenantId,
    userId: o.userId,
    catalogItemId: o.catalogItemId,
    movedOn: o.movedOn,
    transferId,
    note: o.note ?? null,
  };
  const out = await recordStockMovement(tx, {
    ...common,
    locationId: o.fromLocationId,
    kind: "transfer_out",
    quantity: `-${o.quantity}`,
  });
  if (typeof out === "string") return out;
  const into = await recordStockMovement(tx, {
    ...common,
    locationId: o.toLocationId,
    kind: "transfer_in",
    quantity: o.quantity,
  });
  // Cannot be refused once the first half went through: the place and the item were there a moment ago.
  if (typeof into === "string") throw new Error(`transferStock: the second half was refused (${into})`);
  return { transferId };
}

export interface StockMovementRow {
  id: string;
  kind: StockMovementKind;
  quantity: string;
  movedOn: string;
  catalogItemId: string;
  itemName: string;
  itemUnit: QuantityUnit;
  locationId: string;
  locationName: string;
  projectId: string | null;
  projectName: string | null;
  transferId: string | null;
  note: string | null;
  createdAt: Date;
  createdBy: string | null;
}

/**
 * The ledger, newest first: of an item, of a place, of a project, or all of it. The two halves of a transfer were
 * written in one moment: the half that came in is listed first.
 */
export async function findStockMovements(
  tx: TenantTx,
  filter: { catalogItemId?: string; locationId?: string; projectId?: string; limit?: number } = {},
): Promise<StockMovementRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.catalogItemId) {
    assertUuid(filter.catalogItemId, "item id");
    where.push(Prisma.sql`m.catalog_item_id = ${filter.catalogItemId}::uuid`);
  }
  if (filter.locationId) {
    assertUuid(filter.locationId, "location id");
    where.push(Prisma.sql`m.location_id = ${filter.locationId}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`m.project_id = ${filter.projectId}::uuid`);
  }
  const limit = Math.min(Math.max(filter.limit ?? 200, 1), 1000);
  const rows = await tx.$queryRaw<
    {
      id: string;
      kind: string;
      quantity: string;
      moved_on: string;
      catalog_item_id: string;
      item_name: string;
      item_unit: string;
      location_id: string;
      location_name: string;
      project_id: string | null;
      project_name: string | null;
      transfer_id: string | null;
      note: string | null;
      created_at: Date;
      created_by: string | null;
    }[]
  >`
    SELECT m.id, m.kind, m.quantity::text AS quantity, m.moved_on::text AS moved_on, m.catalog_item_id,
           i.name AS item_name, i.unit AS item_unit, m.location_id, coalesce(lp.name, l.name) AS location_name,
           m.project_id, p.name AS project_name, m.transfer_id, m.note, m.created_at, m.created_by
      FROM app.stock_movements m
      JOIN app.catalog_items i ON i.tenant_id = m.tenant_id AND i.id = m.catalog_item_id
      JOIN app.stock_locations l ON l.tenant_id = m.tenant_id AND l.id = m.location_id
      LEFT JOIN app.projects lp ON lp.tenant_id = l.tenant_id AND lp.id = l.project_id
      LEFT JOIN app.projects p ON p.tenant_id = m.tenant_id AND p.id = m.project_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY m.moved_on DESC, m.created_at DESC, m.quantity DESC, m.id
     LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as StockMovementKind,
    quantity: plain(r.quantity),
    movedOn: r.moved_on,
    catalogItemId: r.catalog_item_id,
    itemName: r.item_name,
    itemUnit: r.item_unit as QuantityUnit,
    locationId: r.location_id,
    locationName: r.location_name,
    projectId: r.project_id,
    projectName: r.project_name,
    transferId: r.transfer_id,
    note: r.note,
    createdAt: r.created_at,
    createdBy: r.created_by,
  }));
}

/** Sets the level below which an item is running low, or takes it away with null. False when the item is not there. */
export async function setReorderLevel(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; catalogItemId: string; level: string | null },
): Promise<boolean> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.catalogItemId, "item id");
  if (o.userId) assertUuid(o.userId, "user id");
  const item = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.catalog_items WHERE id = ${o.catalogItemId}::uuid`;
  if (!item[0]) return false;
  if (o.level === null) {
    await tx.$executeRaw`DELETE FROM app.stock_reorder_levels WHERE catalog_item_id = ${o.catalogItemId}::uuid`;
    return true;
  }
  if (!/^\d{1,10}(\.\d{1,3})?$/.test(o.level)) throw new Error("setReorderLevel: not a quantity");
  await tx.$executeRaw`
    INSERT INTO app.stock_reorder_levels (tenant_id, catalog_item_id, reorder_level, created_by)
    VALUES (${o.tenantId}::uuid, ${o.catalogItemId}::uuid, ${o.level}::numeric, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, catalog_item_id) DO UPDATE SET reorder_level = EXCLUDED.reorder_level`;
  return true;
}

/**
 * An item's ledger over all places, oldest first, as what stock costs is worked out from: each movement's
 * quantity and, for what came in at a price, what one unit cost. The newest 5,000 movements.
 */
export async function stockCostLedger(
  tx: TenantTx,
  catalogItemId: string,
): Promise<{ quantity: string; unitCostMinor: number | null; currency: string | null }[]> {
  assertUuid(catalogItemId, "item id");
  const rows = await tx.$queryRaw<
    { quantity: string; unit_cost_minor: bigint | null; currency: string | null }[]
  >`
    SELECT x.quantity::text AS quantity, x.unit_cost_minor, x.currency
      FROM (SELECT m.quantity, m.unit_cost_minor, m.currency, m.moved_on, m.created_at, m.id
              FROM app.stock_movements m
             WHERE m.catalog_item_id = ${catalogItemId}::uuid
             ORDER BY m.moved_on DESC, m.created_at DESC, m.quantity DESC, m.id
             LIMIT 5000) x
     ORDER BY x.moved_on, x.created_at, x.quantity, x.id`;
  return rows.map((r) => ({
    quantity: plain(r.quantity),
    unitCostMinor: r.unit_cost_minor === null ? null : Number(r.unit_cost_minor),
    currency: r.currency?.trim() ?? null,
  }));
}
