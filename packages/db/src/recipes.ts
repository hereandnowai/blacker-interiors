import type { CatalogCategory, QuantityUnit, RecipeInput } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";

/**
 * Recipes (PRD M11, Phase 5 S3): what one unit of a catalogue item uses of each material. This module stores and
 * reads; what a job needs is worked out by `packages/calc` from these and a quote's quantities. Row-level security
 * scopes every query to the tenant.
 */
export interface RecipeLineRow {
  catalogItemId: string;
  materialId: string;
  materialName: string;
  materialCode: string | null;
  materialCategory: CatalogCategory;
  /** The unit the material is counted in. */
  materialUnit: QuantityUnit;
  /** Of the material for one unit of the item, as text with up to four decimals. */
  perUnit: string;
  /** Percent, as text with up to two decimals. */
  wastagePercent: string;
}

/** "0.0450" as "0.045", "10.00" as "10": a number as a person writes it. */
const plain = (value: string): string => (value.includes(".") ? value.replace(/\.?0+$/, "") : value);

/** The recipes of these items, in the order their lines were written. An item without a recipe has no rows. */
export async function findRecipes(tx: TenantTx, itemIds: readonly string[]): Promise<RecipeLineRow[]> {
  if (itemIds.length === 0) return [];
  for (const id of itemIds) assertUuid(id, "item id");
  const rows = await tx.$queryRaw<
    {
      catalog_item_id: string;
      material_item_id: string;
      name: string;
      code: string | null;
      category: string;
      unit: string;
      per_unit: string;
      wastage_percent: string;
    }[]
  >`
    SELECT r.catalog_item_id, r.material_item_id, m.name, m.code, m.category, m.unit,
           r.per_unit::text AS per_unit, r.wastage_percent::text AS wastage_percent
      FROM app.catalog_item_materials r
      JOIN app.catalog_items m ON m.tenant_id = r.tenant_id AND m.id = r.material_item_id
     WHERE r.catalog_item_id IN (${Prisma.join(itemIds.map((id) => Prisma.sql`${id}::uuid`))})
     ORDER BY r.catalog_item_id, r.position, lower(m.name), r.material_item_id`;
  return rows.map((r) => ({
    catalogItemId: r.catalog_item_id,
    materialId: r.material_item_id,
    materialName: r.name,
    materialCode: r.code,
    materialCategory: r.category as CatalogCategory,
    materialUnit: r.unit as QuantityUnit,
    perUnit: plain(r.per_unit),
    wastagePercent: plain(r.wastage_percent),
  }));
}

/**
 * Writes an item's recipe as a whole: what was there is replaced. "no_item" when the item is not there,
 * "no_material" when a material is not, "own_material" when the item is listed as a material of itself.
 */
export async function setRecipe(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; catalogItemId: string; materials: RecipeInput["materials"] },
): Promise<"saved" | "no_item" | "no_material" | "own_material"> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.catalogItemId, "item id");
  if (o.userId) assertUuid(o.userId, "user id");
  for (const m of o.materials) assertUuid(m.materialId, "material id");
  if (o.materials.some((m) => m.materialId === o.catalogItemId)) return "own_material";
  const ids = [o.catalogItemId, ...o.materials.map((m) => m.materialId)];
  const there = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.catalog_items WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`;
  const found = new Set(there.map((r) => r.id));
  if (!found.has(o.catalogItemId)) return "no_item";
  if (o.materials.some((m) => !found.has(m.materialId))) return "no_material";
  await tx.$executeRaw`DELETE FROM app.catalog_item_materials WHERE catalog_item_id = ${o.catalogItemId}::uuid`;
  for (const [position, m] of o.materials.entries()) {
    await tx.$executeRaw`
      INSERT INTO app.catalog_item_materials (tenant_id, catalog_item_id, material_item_id, per_unit,
                                              wastage_percent, position, created_by)
      VALUES (${o.tenantId}::uuid, ${o.catalogItemId}::uuid, ${m.materialId}::uuid, ${m.perUnit}::numeric,
              ${m.wastagePercent}::numeric, ${position}, ${o.userId}::uuid)`;
  }
  return "saved";
}

/**
 * What has gone to a project of each material, and what is at its site: issues less what came back, and what the
 * site holds, as text with up to three decimals. Only materials with something of either are returned.
 */
export async function projectMaterials(
  tx: TenantTx,
  projectId: string,
): Promise<{ catalogItemId: string; issued: string; atSite: string }[]> {
  assertUuid(projectId, "project id");
  const rows = await tx.$queryRaw<{ catalog_item_id: string; issued: string; at_site: string }[]>`
    SELECT x.catalog_item_id, sum(x.issued)::text AS issued, sum(x.at_site)::text AS at_site
      FROM (
        SELECT m.catalog_item_id, -m.quantity AS issued, 0::numeric AS at_site
          FROM app.stock_movements m
         WHERE m.project_id = ${projectId}::uuid AND m.kind IN ('issue', 'return')
        UNION ALL
        SELECT m.catalog_item_id, 0::numeric, m.quantity
          FROM app.stock_movements m
          JOIN app.stock_locations l ON l.tenant_id = m.tenant_id AND l.id = m.location_id
         WHERE l.kind = 'site' AND l.project_id = ${projectId}::uuid
      ) x
     GROUP BY x.catalog_item_id
    HAVING sum(x.issued) <> 0 OR sum(x.at_site) <> 0`;
  return rows.map((r) => ({
    catalogItemId: r.catalog_item_id,
    // More may have come back than went out only by a mistake in the ledger; it then counts as nothing issued.
    issued: r.issued.startsWith("-") ? "0" : plain(r.issued),
    atSite: r.at_site.startsWith("-") ? "0" : plain(r.at_site),
  }));
}
