import {
  catalogItemProblem,
  type CatalogCategory,
  type CreateCatalogItem,
  type CreatePriceList,
  type DesignItemKind,
  type MeasureKey,
  type PricingKind,
  type QuantityUnit,
  type UpdateCatalogItem,
  type UpdatePriceList,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { toPrefixQuery } from "./leads.js";

/**
 * Catalogue and rate card (PRD M7, Phase 2 S4). An item says what is sold and how it is priced; its price lives in a
 * price list, which has a currency and a period. Row-level security scopes every query to the tenant. What an item
 * costs the firm is returned only when the caller asks for it (`withCost`), which the API ties to `catalog.manage`.
 */
export interface CatalogItemRow {
  id: string;
  code: string | null;
  name: string;
  category: CatalogCategory;
  description: string | null;
  pricing: PricingKind;
  unit: QuantityUnit;
  measure: MeasureKey | null;
  formula: string | null;
  taxCode: string | null;
  /** How it is built in the 3D view, and its usual size in millimetres (plain decimals, exact). */
  shapeKind: DesignItemKind | null;
  usualWidthMm: string | null;
  usualDepthMm: string | null;
  usualHeightMm: string | null;
  tags: string[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface RawItem {
  id: string;
  code: string | null;
  name: string;
  category: string;
  description: string | null;
  pricing: string;
  unit: string;
  measure: string | null;
  formula: string | null;
  tax_code: string | null;
  shape_kind: string | null;
  usual_width_mm: string | null;
  usual_depth_mm: string | null;
  usual_height_mm: string | null;
  tags: string[];
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

const ITEM_COLUMNS = Prisma.sql`
  i.id, i.code, i.name, i.category, i.description, i.pricing, i.unit, i.measure, i.formula, i.tax_code,
  i.shape_kind, i.usual_width_mm::text AS usual_width_mm, i.usual_depth_mm::text AS usual_depth_mm,
  i.usual_height_mm::text AS usual_height_mm, i.tags, i.active, i.created_at, i.updated_at`;

const toItem = (r: RawItem): CatalogItemRow => ({
  id: r.id,
  code: r.code,
  name: r.name,
  category: r.category as CatalogCategory,
  description: r.description,
  pricing: r.pricing as PricingKind,
  unit: r.unit as QuantityUnit,
  measure: r.measure as MeasureKey | null,
  formula: r.formula,
  taxCode: r.tax_code,
  shapeKind: r.shape_kind as DesignItemKind | null,
  usualWidthMm: r.usual_width_mm,
  usualDepthMm: r.usual_depth_mm,
  usualHeightMm: r.usual_height_mm,
  tags: r.tags,
  active: r.active,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface CatalogFilter {
  id?: string;
  /** Free text: every word must match the start of a word in the name, the code or the description. */
  q?: string;
  category?: CatalogCategory;
  activeOnly?: boolean;
  /** Continues after this item in name order. */
  after?: { name: string; id: string };
  limit?: number;
}

/** Items in name order (the order of a printed rate card), then by id so that the order is always the same. */
export async function findCatalogItems(tx: TenantTx, filter: CatalogFilter = {}): Promise<CatalogItemRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "item id");
    where.push(Prisma.sql`i.id = ${filter.id}::uuid`);
  }
  if (filter.category) where.push(Prisma.sql`i.category = ${filter.category}`);
  if (filter.activeOnly) where.push(Prisma.sql`i.active`);
  const text = filter.q?.trim();
  if (text) {
    const prefix = toPrefixQuery(text);
    where.push(prefix ? Prisma.sql`i.search @@ to_tsquery('simple', ${prefix})` : Prisma.sql`false`);
  }
  if (filter.after) {
    assertUuid(filter.after.id, "cursor id");
    where.push(
      Prisma.sql`(lower(i.name), i.id) > (${filter.after.name.toLowerCase()}, ${filter.after.id}::uuid)`,
    );
  }
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 501);
  const rows = await tx.$queryRaw<RawItem[]>`
    SELECT ${ITEM_COLUMNS}
      FROM app.catalog_items i
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY lower(i.name), i.id
     LIMIT ${limit}`;
  return rows.map(toItem);
}

const codeTaken = async (
  tx: TenantTx,
  code: string | null | undefined,
  exceptId?: string,
): Promise<boolean> => {
  if (!code) return false;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.catalog_items WHERE lower(code) = ${code.toLowerCase()} LIMIT 2`;
  return rows.some((r) => r.id !== exceptId);
};

export async function createCatalogItem(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; item: CreateCatalogItem },
): Promise<CatalogItemRow | "code_taken"> {
  assertUuid(o.tenantId);
  if (await codeTaken(tx, o.item.code)) return "code_taken";
  const row = await tx.catalog_items.create({
    data: {
      tenant_id: o.tenantId,
      code: o.item.code ?? null,
      name: o.item.name,
      category: o.item.category,
      description: o.item.description ?? null,
      pricing: o.item.pricing,
      unit: o.item.unit,
      measure: o.item.measure ?? null,
      formula: o.item.formula ?? null,
      tax_code: o.item.taxCode ?? null,
      shape_kind: o.item.shapeKind ?? null,
      usual_width_mm: o.item.usualWidthMm ?? null,
      usual_depth_mm: o.item.usualDepthMm ?? null,
      usual_height_mm: o.item.usualHeightMm ?? null,
      tags: o.item.tags,
      active: o.item.active,
      created_by: o.userId,
    },
    select: { id: true },
  });
  const [item] = await findCatalogItems(tx, { id: row.id });
  if (!item) throw new Error("Created catalogue item is not readable");
  return item;
}

/**
 * Changes an item. The fields that depend on each other (how it is priced, its unit, its formula, its measure) are
 * checked on the result of the change, so that changing one of them cannot leave an item that makes no sense.
 */
export async function updateCatalogItem(
  tx: TenantTx,
  o: { id: string; changes: UpdateCatalogItem },
): Promise<CatalogItemRow | "not_found" | "code_taken" | { field: string; message: string }> {
  const [current] = await findCatalogItems(tx, { id: o.id });
  if (!current) return "not_found";
  const c = o.changes;
  const next = {
    pricing: c.pricing ?? current.pricing,
    unit: c.unit ?? current.unit,
    measure: c.measure === undefined ? current.measure : c.measure,
    formula: c.formula === undefined ? current.formula : c.formula,
  };
  const problem = catalogItemProblem(next);
  if (problem) return problem;
  if (c.code && (await codeTaken(tx, c.code, o.id))) return "code_taken";
  await tx.catalog_items.update({
    where: { id: o.id },
    data: {
      ...(c.code !== undefined ? { code: c.code } : {}),
      ...(c.name !== undefined ? { name: c.name } : {}),
      ...(c.category !== undefined ? { category: c.category } : {}),
      ...(c.description !== undefined ? { description: c.description } : {}),
      ...(c.pricing !== undefined ? { pricing: c.pricing } : {}),
      ...(c.unit !== undefined ? { unit: c.unit } : {}),
      ...(c.measure !== undefined ? { measure: c.measure } : {}),
      ...(c.formula !== undefined ? { formula: c.formula } : {}),
      ...(c.taxCode !== undefined ? { tax_code: c.taxCode } : {}),
      ...(c.shapeKind !== undefined ? { shape_kind: c.shapeKind } : {}),
      ...(c.usualWidthMm !== undefined ? { usual_width_mm: c.usualWidthMm } : {}),
      ...(c.usualDepthMm !== undefined ? { usual_depth_mm: c.usualDepthMm } : {}),
      ...(c.usualHeightMm !== undefined ? { usual_height_mm: c.usualHeightMm } : {}),
      ...(c.tags !== undefined ? { tags: c.tags } : {}),
      ...(c.active !== undefined ? { active: c.active } : {}),
    },
    select: { id: true },
  });
  const [item] = await findCatalogItems(tx, { id: o.id });
  if (!item) throw new Error("Updated catalogue item is not readable");
  return item;
}

/** Removes an item and its prices. An item that should only stop being offered is switched off instead. */
export async function deleteCatalogItem(tx: TenantTx, id: string): Promise<boolean | "in_use"> {
  assertUuid(id, "item id");
  // The stock ledger and purchase orders are never rewritten: an item that has ever been in stock, on an order or
  // on a request for prices stays, and is switched off instead.
  const used = await tx.$queryRaw<{ used: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM app.stock_movements WHERE catalog_item_id = ${id}::uuid)
        OR EXISTS (SELECT 1 FROM app.purchase_order_lines WHERE catalog_item_id = ${id}::uuid)
        OR EXISTS (SELECT 1 FROM app.rfq_lines WHERE catalog_item_id = ${id}::uuid) AS used`;
  if (used[0]?.used) return "in_use";
  const gone = await tx.catalog_items.deleteMany({ where: { id } });
  return gone.count > 0;
}

export interface PriceListRow {
  id: string;
  name: string;
  currency: string;
  region: string | null;
  /** Calendar dates as text, `YYYY-MM-DD`. */
  validFrom: string;
  validTo: string | null;
  active: boolean;
  /** How many items have a price in this list. */
  items: number;
}

interface RawList {
  id: string;
  name: string;
  currency: string;
  region: string | null;
  valid_from: string;
  valid_to: string | null;
  active: boolean;
  items: number;
}

const toList = (r: RawList): PriceListRow => ({
  id: r.id,
  name: r.name,
  currency: r.currency.trim(),
  region: r.region,
  validFrom: r.valid_from,
  validTo: r.valid_to,
  active: r.active,
  items: r.items,
});

/** Price lists, the newest period first. Dates leave the database as text so that no time zone can shift them. */
export async function findPriceLists(tx: TenantTx, filter: { id?: string } = {}): Promise<PriceListRow[]> {
  if (filter.id) assertUuid(filter.id, "price list id");
  const byId = filter.id ? Prisma.sql`p.id = ${filter.id}::uuid` : Prisma.sql`true`;
  const rows = await tx.$queryRaw<RawList[]>`
    SELECT p.id, p.name, p.currency, p.region, p.valid_from::text AS valid_from, p.valid_to::text AS valid_to,
           p.active,
           (SELECT count(*)::int FROM app.price_list_items x
             WHERE x.tenant_id = p.tenant_id AND x.price_list_id = p.id) AS items
      FROM app.price_lists p
     WHERE ${byId}
     ORDER BY p.valid_from DESC, lower(p.name), p.id`;
  return rows.map(toList);
}

const nameTaken = async (tx: TenantTx, name: string, exceptId?: string): Promise<boolean> => {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.price_lists WHERE lower(name) = ${name.toLowerCase()} LIMIT 2`;
  return rows.some((r) => r.id !== exceptId);
};

const day = (date: string): Date => new Date(`${date}T00:00:00.000Z`);

export async function createPriceList(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; list: CreatePriceList },
): Promise<PriceListRow | "name_taken" | "unknown_currency"> {
  assertUuid(o.tenantId);
  if (await nameTaken(tx, o.list.name)) return "name_taken";
  const known = await tx.$queryRaw<{ code: string }[]>`
    SELECT code FROM ref.currencies WHERE code = ${o.list.currency}`;
  if (known.length === 0) return "unknown_currency";
  const row = await tx.price_lists.create({
    data: {
      tenant_id: o.tenantId,
      name: o.list.name,
      currency: o.list.currency,
      region: o.list.region ?? null,
      valid_from: day(o.list.validFrom),
      valid_to: o.list.validTo ? day(o.list.validTo) : null,
      active: o.list.active,
      created_by: o.userId,
    },
    select: { id: true },
  });
  const [list] = await findPriceLists(tx, { id: row.id });
  if (!list) throw new Error("Created price list is not readable");
  return list;
}

export async function updatePriceList(
  tx: TenantTx,
  o: { id: string; changes: UpdatePriceList },
): Promise<PriceListRow | "not_found" | "name_taken" | "bad_period"> {
  const [current] = await findPriceLists(tx, { id: o.id });
  if (!current) return "not_found";
  const c = o.changes;
  const from = c.validFrom ?? current.validFrom;
  const to = c.validTo === undefined ? current.validTo : c.validTo;
  if (to !== null && to < from) return "bad_period";
  if (c.name !== undefined && (await nameTaken(tx, c.name, o.id))) return "name_taken";
  await tx.price_lists.update({
    where: { id: o.id },
    data: {
      ...(c.name !== undefined ? { name: c.name } : {}),
      ...(c.region !== undefined ? { region: c.region } : {}),
      ...(c.validFrom !== undefined ? { valid_from: day(c.validFrom) } : {}),
      ...(c.validTo !== undefined ? { valid_to: c.validTo ? day(c.validTo) : null } : {}),
      ...(c.active !== undefined ? { active: c.active } : {}),
    },
    select: { id: true },
  });
  const [list] = await findPriceLists(tx, { id: o.id });
  if (!list) throw new Error("Updated price list is not readable");
  return list;
}

export async function deletePriceList(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "price list id");
  const gone = await tx.price_lists.deleteMany({ where: { id } });
  return gone.count > 0;
}

export interface PricedItemRow {
  item: Pick<CatalogItemRow, "id" | "code" | "name" | "category" | "pricing" | "unit" | "active">;
  /** Null when the item has no price in this list. */
  sellMinor: number | null;
  /** Null when not known, and always null unless the caller asked for costs. */
  costMinor: number | null;
}

/** Every item with its price in one list (or none), in name order: the page a rate card is edited on. */
export async function priceListItems(
  tx: TenantTx,
  o: { priceListId: string; withCost: boolean },
): Promise<PricedItemRow[]> {
  assertUuid(o.priceListId, "price list id");
  const rows = await tx.$queryRaw<
    (Pick<RawItem, "id" | "code" | "name" | "category" | "pricing" | "unit" | "active"> & {
      sell_minor: bigint | null;
      cost_minor: bigint | null;
    })[]
  >`
    SELECT i.id, i.code, i.name, i.category, i.pricing, i.unit, i.active, x.sell_minor, x.cost_minor
      FROM app.catalog_items i
      LEFT JOIN app.price_list_items x
        ON x.tenant_id = i.tenant_id AND x.catalog_item_id = i.id AND x.price_list_id = ${o.priceListId}::uuid
     WHERE i.active OR x.id IS NOT NULL
     ORDER BY lower(i.name), i.id`;
  return rows.map((r) => ({
    item: {
      id: r.id,
      code: r.code,
      name: r.name,
      category: r.category as CatalogCategory,
      pricing: r.pricing as PricingKind,
      unit: r.unit as QuantityUnit,
      active: r.active,
    },
    sellMinor: r.sell_minor === null ? null : Number(r.sell_minor),
    costMinor: o.withCost && r.cost_minor !== null ? Number(r.cost_minor) : null,
  }));
}

/** Sets an item's price in a list; false when the list or the item is not there. */
export async function setPrice(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    priceListId: string;
    itemId: string;
    sellMinor: number;
    /** Left out: the cost on record stays as it is. Null: it is cleared. */
    costMinor?: number | null | undefined;
  },
): Promise<boolean> {
  assertUuid(o.tenantId);
  assertUuid(o.priceListId, "price list id");
  assertUuid(o.itemId, "item id");
  const [list, item] = await Promise.all([
    tx.price_lists.findUnique({ where: { id: o.priceListId }, select: { id: true } }),
    tx.catalog_items.findUnique({ where: { id: o.itemId }, select: { id: true } }),
  ]);
  if (!list || !item) return false;
  await tx.price_list_items.upsert({
    where: {
      tenant_id_price_list_id_catalog_item_id: {
        tenant_id: o.tenantId,
        price_list_id: o.priceListId,
        catalog_item_id: o.itemId,
      },
    },
    update: { sell_minor: o.sellMinor, ...(o.costMinor !== undefined ? { cost_minor: o.costMinor } : {}) },
    create: {
      tenant_id: o.tenantId,
      price_list_id: o.priceListId,
      catalog_item_id: o.itemId,
      sell_minor: o.sellMinor,
      cost_minor: o.costMinor ?? null,
      created_by: o.userId,
    },
    select: { id: true },
  });
  return true;
}

/** Takes an item out of a list; returns whether it had a price there. */
export async function removePrice(
  tx: TenantTx,
  o: { priceListId: string; itemId: string },
): Promise<boolean> {
  assertUuid(o.priceListId, "price list id");
  assertUuid(o.itemId, "item id");
  const gone = await tx.price_list_items.deleteMany({
    where: { price_list_id: o.priceListId, catalog_item_id: o.itemId },
  });
  return gone.count > 0;
}

export interface RateRow {
  itemId: string;
  priceListId: string;
  priceListName: string;
  sellMinor: number;
  costMinor: number | null;
}

/**
 * The rate of each item on a day, in one currency: from the list that is in use, covers that day and started most
 * recently (the newer list wins where two overlap). `itemId` asks for one item; without it, every priced item.
 */
export async function ratesOn(
  tx: TenantTx,
  o: { currency: string; on: string; itemId?: string; withCost: boolean },
): Promise<RateRow[]> {
  if (!/^[A-Z]{3}$/.test(o.currency)) throw new Error("ratesOn: not a currency code");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.on)) throw new Error("ratesOn: the day must be YYYY-MM-DD");
  if (o.itemId) assertUuid(o.itemId, "item id");
  const byItem = o.itemId ? Prisma.sql`x.catalog_item_id = ${o.itemId}::uuid` : Prisma.sql`true`;
  const rows = await tx.$queryRaw<
    { item_id: string; list_id: string; list_name: string; sell_minor: bigint; cost_minor: bigint | null }[]
  >`
    SELECT DISTINCT ON (x.catalog_item_id)
           x.catalog_item_id AS item_id, p.id AS list_id, p.name AS list_name, x.sell_minor, x.cost_minor
      FROM app.price_list_items x
      JOIN app.price_lists p ON p.tenant_id = x.tenant_id AND p.id = x.price_list_id
     WHERE p.active AND p.currency = ${o.currency}
       AND p.valid_from <= ${o.on}::date AND (p.valid_to IS NULL OR p.valid_to >= ${o.on}::date)
       AND ${byItem}
     ORDER BY x.catalog_item_id, p.valid_from DESC, p.created_at DESC, p.id`;
  return rows.map((r) => ({
    itemId: r.item_id,
    priceListId: r.list_id,
    priceListName: r.list_name,
    sellMinor: Number(r.sell_minor),
    costMinor: o.withCost && r.cost_minor !== null ? Number(r.cost_minor) : null,
  }));
}
