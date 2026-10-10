import type {
  CatalogCategory,
  CreateVendor,
  QuantityUnit,
  UpdateVendor,
  VendorPriceInput,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { toPrefixQuery } from "./leads.js";

/**
 * Vendors and what they charge (PRD M11, Phase 5 S1). A vendor's price for a catalogue item is for one pack as the
 * vendor sells it, from a day on; a later price does not replace an earlier one. Row-level security scopes every
 * query to the tenant; who may see what things cost is the caller's rule (`vendors.read`).
 */
export interface VendorRow {
  id: string;
  code: string | null;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  taxNumber: string | null;
  paymentTerms: string | null;
  notes: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface RawVendor {
  id: string;
  code: string | null;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  tax_number: string | null;
  payment_terms: string | null;
  notes: string | null;
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

const VENDOR_COLUMNS = Prisma.sql`
  v.id, v.code, v.name, v.contact_name, v.phone, v.email, v.address, v.city, v.region, v.country, v.tax_number,
  v.payment_terms, v.notes, v.active, v.created_at, v.updated_at`;

const toVendor = (r: RawVendor): VendorRow => ({
  id: r.id,
  code: r.code,
  name: r.name,
  contactName: r.contact_name,
  phone: r.phone,
  email: r.email,
  address: r.address,
  city: r.city,
  region: r.region,
  country: r.country?.trim() ?? null,
  taxNumber: r.tax_number,
  paymentTerms: r.payment_terms,
  notes: r.notes,
  active: r.active,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Vendors by id or by words of their name, code, contact or city, in the order of their names. */
export async function findVendors(
  tx: TenantTx,
  filter: { id?: string; q?: string; activeOnly?: boolean; limit?: number } = {},
): Promise<VendorRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "vendor id");
    where.push(Prisma.sql`v.id = ${filter.id}::uuid`);
  }
  if (filter.activeOnly) where.push(Prisma.sql`v.active`);
  const text = filter.q?.trim();
  if (text) {
    const prefix = toPrefixQuery(text);
    where.push(prefix ? Prisma.sql`v.search @@ to_tsquery('simple', ${prefix})` : Prisma.sql`false`);
  }
  const limit = Math.min(Math.max(filter.limit ?? 200, 1), 501);
  const rows = await tx.$queryRaw<RawVendor[]>`
    SELECT ${VENDOR_COLUMNS}
      FROM app.vendors v
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY lower(v.name), v.id
     LIMIT ${limit}`;
  return rows.map(toVendor);
}

/** Which of a vendor's name and code another vendor already has. */
const taken = async (
  tx: TenantTx,
  o: { name?: string | undefined; code?: string | null | undefined },
  exceptId?: string,
): Promise<"name_taken" | "code_taken" | null> => {
  if (o.name !== undefined) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.vendors WHERE lower(name) = ${o.name.toLowerCase()} LIMIT 2`;
    if (rows.some((r) => r.id !== exceptId)) return "name_taken";
  }
  if (o.code) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.vendors WHERE lower(code) = ${o.code.toLowerCase()} LIMIT 2`;
    if (rows.some((r) => r.id !== exceptId)) return "code_taken";
  }
  return null;
};

export async function createVendor(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; vendor: CreateVendor },
): Promise<VendorRow | "name_taken" | "code_taken"> {
  assertUuid(o.tenantId, "tenant id");
  if (o.userId) assertUuid(o.userId, "user id");
  const v = o.vendor;
  const clash = await taken(tx, v);
  if (clash) return clash;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.vendors (tenant_id, code, name, contact_name, phone, email, address, city, region, country,
                             tax_number, payment_terms, notes, active, created_by)
    VALUES (${o.tenantId}::uuid, ${v.code ?? null}, ${v.name}, ${v.contactName ?? null}, ${v.phone ?? null},
            ${v.email ?? null}, ${v.address ?? null}, ${v.city ?? null}, ${v.region ?? null},
            ${v.country ?? null}, ${v.taxNumber ?? null}, ${v.paymentTerms ?? null}, ${v.notes ?? null},
            ${v.active}, ${o.userId}::uuid)
    RETURNING id`;
  const [made] = await findVendors(tx, { id: rows[0]?.id ?? "" });
  if (!made) throw new Error("createVendor: nothing was written");
  return made;
}

/** Changes the fields that are given; a field given as null is cleared. Null when the vendor is not there. */
export async function updateVendor(
  tx: TenantTx,
  id: string,
  patch: UpdateVendor,
): Promise<VendorRow | "name_taken" | "code_taken" | null> {
  assertUuid(id, "vendor id");
  const clash = await taken(tx, patch, id);
  if (clash) return clash;
  const set: Prisma.Sql[] = [];
  const put = (column: string, value: string | boolean | null | undefined): void => {
    if (value !== undefined) set.push(Prisma.sql`${Prisma.raw(column)} = ${value}`);
  };
  put("code", patch.code);
  put("name", patch.name);
  put("contact_name", patch.contactName);
  put("phone", patch.phone);
  put("email", patch.email);
  put("address", patch.address);
  put("city", patch.city);
  put("region", patch.region);
  put("country", patch.country);
  put("tax_number", patch.taxNumber);
  put("payment_terms", patch.paymentTerms);
  put("notes", patch.notes);
  put("active", patch.active);
  if (set.length > 0)
    await tx.$executeRaw`UPDATE app.vendors SET ${Prisma.join(set, ", ")} WHERE id = ${id}::uuid`;
  const [row] = await findVendors(tx, { id });
  return row ?? null;
}

/**
 * Removes a vendor with its prices. False when it is not there; "in_use" when purchase orders or requests for
 * prices name it, which keep their vendor: it is then switched off instead.
 */
export async function deleteVendor(tx: TenantTx, id: string): Promise<boolean | "in_use"> {
  assertUuid(id, "vendor id");
  const used = await tx.$queryRaw<{ used: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM app.purchase_orders WHERE vendor_id = ${id}::uuid)
        OR EXISTS (SELECT 1 FROM app.rfq_vendors WHERE vendor_id = ${id}::uuid) AS used`;
  if (used[0]?.used) return "in_use";
  const gone = await tx.$executeRaw`DELETE FROM app.vendors WHERE id = ${id}::uuid`;
  return gone > 0;
}

/** What a vendor charges for an item from a day on, with the names that go with it. */
export interface VendorPriceRow {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorActive: boolean;
  catalogItemId: string;
  itemName: string;
  itemCode: string | null;
  itemCategory: CatalogCategory;
  /** The item's own unit, in which stock of it is counted. */
  itemUnit: QuantityUnit;
  currency: string;
  /** For one pack, before tax. */
  priceMinor: number;
  /** How many of the item's unit one pack holds, as text with up to three decimals ("1", "32", "2.5"). */
  packSize: string;
  packLabel: string | null;
  minPacks: string | null;
  leadDays: number | null;
  vendorCode: string | null;
  validFrom: string;
  note: string | null;
  /** True for the newest price that holds on the day asked about: the one an order would use. */
  current: boolean;
}

interface RawPrice {
  id: string;
  vendor_id: string;
  vendor_name: string;
  vendor_active: boolean;
  catalog_item_id: string;
  item_name: string;
  item_code: string | null;
  item_category: string;
  item_unit: string;
  currency: string;
  price_minor: bigint;
  pack_size: string;
  pack_label: string | null;
  min_packs: string | null;
  lead_days: number | null;
  vendor_code: string | null;
  valid_from: string;
  note: string | null;
  current: boolean;
}

/** "32.000" as "32", "2.500" as "2.5": a quantity as a person writes it. */
const plain = (quantity: string): string =>
  quantity.includes(".") ? quantity.replace(/\.?0+$/, "") : quantity;

/**
 * Vendor prices of one vendor, or of one item across vendors, each marked whether it is the one that holds on
 * `on` (the newest that has started by then). With `currentOnly`, only those. In the order of the item's name,
 * then the vendor's, newest first.
 */
export async function findVendorPrices(
  tx: TenantTx,
  filter: { vendorId?: string; catalogItemId?: string; on: string; currentOnly?: boolean },
): Promise<VendorPriceRow[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filter.on)) throw new Error("findVendorPrices: not a date");
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.vendorId) {
    assertUuid(filter.vendorId, "vendor id");
    where.push(Prisma.sql`p.vendor_id = ${filter.vendorId}::uuid`);
  }
  if (filter.catalogItemId) {
    assertUuid(filter.catalogItemId, "item id");
    where.push(Prisma.sql`p.catalog_item_id = ${filter.catalogItemId}::uuid`);
  }
  const rows = await tx.$queryRaw<RawPrice[]>`
    SELECT * FROM (
      SELECT p.id, p.vendor_id, v.name AS vendor_name, v.active AS vendor_active, p.catalog_item_id,
             i.name AS item_name, i.code AS item_code, i.category AS item_category, i.unit AS item_unit,
             p.currency, p.price_minor, p.pack_size::text AS pack_size, p.pack_label,
             p.min_packs::text AS min_packs, p.lead_days, p.vendor_code, p.valid_from::text AS valid_from, p.note,
             p.valid_from = (SELECT max(n.valid_from) FROM app.vendor_prices n
                              WHERE n.tenant_id = p.tenant_id AND n.vendor_id = p.vendor_id
                                AND n.catalog_item_id = p.catalog_item_id AND n.currency = p.currency
                                AND n.valid_from <= ${filter.on}::date) AS current
        FROM app.vendor_prices p
        JOIN app.vendors v ON v.tenant_id = p.tenant_id AND v.id = p.vendor_id
        JOIN app.catalog_items i ON i.tenant_id = p.tenant_id AND i.id = p.catalog_item_id
       WHERE ${Prisma.join(where, " AND ")}
    ) x
    WHERE ${filter.currentOnly ? Prisma.sql`x.current` : Prisma.sql`true`}
    ORDER BY lower(x.item_name), x.catalog_item_id, lower(x.vendor_name), x.vendor_id, x.valid_from DESC
    LIMIT 1000`;
  return rows.map((r) => ({
    id: r.id,
    vendorId: r.vendor_id,
    vendorName: r.vendor_name,
    vendorActive: r.vendor_active,
    catalogItemId: r.catalog_item_id,
    itemName: r.item_name,
    itemCode: r.item_code,
    itemCategory: r.item_category as CatalogCategory,
    itemUnit: r.item_unit as QuantityUnit,
    currency: r.currency.trim(),
    priceMinor: Number(r.price_minor),
    packSize: plain(r.pack_size),
    packLabel: r.pack_label,
    minPacks: r.min_packs === null ? null : plain(r.min_packs),
    leadDays: r.lead_days,
    vendorCode: r.vendor_code,
    validFrom: r.valid_from,
    note: r.note,
    current: r.current,
  }));
}

/**
 * Writes what a vendor charges for an item from a day on; the same vendor, item and day again replaces what was
 * written. "no_vendor", "no_item" or "no_currency" when one of them is not there.
 */
export async function saveVendorPrice(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; vendorId: string; price: VendorPriceInput },
): Promise<{ id: string } | "no_vendor" | "no_item" | "no_currency"> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.vendorId, "vendor id");
  if (o.userId) assertUuid(o.userId, "user id");
  const p = o.price;
  assertUuid(p.catalogItemId, "item id");
  const there = await tx.$queryRaw<{ vendor: boolean; item: boolean; currency: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM app.vendors WHERE id = ${o.vendorId}::uuid) AS vendor,
           EXISTS (SELECT 1 FROM app.catalog_items WHERE id = ${p.catalogItemId}::uuid) AS item,
           EXISTS (SELECT 1 FROM ref.currencies WHERE code = ${p.currency}) AS currency`;
  if (!there[0]?.vendor) return "no_vendor";
  if (!there[0].item) return "no_item";
  if (!there[0].currency) return "no_currency";
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.vendor_prices (tenant_id, vendor_id, catalog_item_id, currency, price_minor, pack_size,
                                   pack_label, min_packs, lead_days, vendor_code, valid_from, note, created_by)
    VALUES (${o.tenantId}::uuid, ${o.vendorId}::uuid, ${p.catalogItemId}::uuid, ${p.currency},
            ${p.priceMinor}::bigint, ${p.packSize}::numeric, ${p.packLabel ?? null},
            ${p.minPacks ?? null}::numeric, ${p.leadDays ?? null}::integer, ${p.vendorCode ?? null},
            ${p.validFrom}::date, ${p.note ?? null}, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, vendor_id, catalog_item_id, valid_from) DO UPDATE
      SET currency = EXCLUDED.currency, price_minor = EXCLUDED.price_minor, pack_size = EXCLUDED.pack_size,
          pack_label = EXCLUDED.pack_label, min_packs = EXCLUDED.min_packs, lead_days = EXCLUDED.lead_days,
          vendor_code = EXCLUDED.vendor_code, note = EXCLUDED.note
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("saveVendorPrice: nothing was written");
  return made;
}

/** Removes one price of a vendor. False when it is not there, or is another vendor's. */
export async function deleteVendorPrice(tx: TenantTx, o: { vendorId: string; id: string }): Promise<boolean> {
  assertUuid(o.vendorId, "vendor id");
  assertUuid(o.id, "price id");
  const gone = await tx.$executeRaw`
    DELETE FROM app.vendor_prices WHERE id = ${o.id}::uuid AND vendor_id = ${o.vendorId}::uuid`;
  return gone > 0;
}
