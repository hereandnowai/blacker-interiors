import type { PurchaseOrderStatus, QuantityUnit, RfqStatus, RfqVendorStatus } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { nextCounter } from "./counters.js";

/**
 * Requests for prices (PRD M11, Phase 5 S4). A request lists what is needed; vendors are asked; each answer prices
 * the lines the vendor can supply. This module stores and reads; the API compares the answers with
 * `packages/calc`. Row-level security scopes every query to the tenant.
 */
export const RFQ_COUNTER_KEY = "rfqs.counter";

export interface RfqLineRow {
  id: string;
  catalogItemId: string;
  /** The item's name and unit as they were when it was asked for. */
  description: string;
  unit: QuantityUnit;
  /** What is needed, in the item's own unit; text with up to three decimals. */
  quantity: string;
}

export interface RfqOfferRow {
  lineId: string;
  /** Of one pack, before tax. */
  priceMinor: number;
  packSize: string;
  packLabel: string | null;
}

export interface RfqVendorRow {
  id: string;
  vendorId: string;
  vendorName: string;
  status: RfqVendorStatus;
  answeredOn: string | null;
  leadDays: number | null;
  note: string | null;
  /** The purchase order that was made from this answer. */
  order: { id: string; number: string | null; status: PurchaseOrderStatus } | null;
  offers: RfqOfferRow[];
}

export interface RfqRow {
  id: string;
  number: string;
  status: RfqStatus;
  projectId: string | null;
  projectName: string | null;
  currency: string;
  neededBy: string | null;
  notes: string | null;
  createdAt: Date;
  createdBy: string | null;
  lineCount: number;
  vendorCount: number;
  answeredCount: number;
  /** Only when one request is asked for by its id. */
  lines: RfqLineRow[];
  vendors: RfqVendorRow[];
}

interface Raw {
  id: string;
  number: string;
  status: string;
  project_id: string | null;
  project_name: string | null;
  currency: string;
  needed_by: string | null;
  notes: string | null;
  created_at: Date;
  created_by: string | null;
  line_count: number;
  vendor_count: number;
  answered_count: number;
}

/** "32.000" as "32", "2.500" as "2.5": a quantity as a person writes it. */
const plain = (value: string): string => (value.includes(".") ? value.replace(/\.?0+$/, "") : value);

async function linesOf(tx: TenantTx, rfqId: string): Promise<RfqLineRow[]> {
  const rows = await tx.$queryRaw<
    { id: string; catalog_item_id: string; description: string; unit: string; quantity: string }[]
  >`
    SELECT id, catalog_item_id, description, unit, quantity::text AS quantity
      FROM app.rfq_lines
     WHERE rfq_id = ${rfqId}::uuid
     ORDER BY position`;
  return rows.map((r) => ({
    id: r.id,
    catalogItemId: r.catalog_item_id,
    description: r.description,
    unit: r.unit as QuantityUnit,
    quantity: plain(r.quantity),
  }));
}

async function vendorsOf(tx: TenantTx, rfqId: string): Promise<RfqVendorRow[]> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      vendor_id: string;
      vendor_name: string;
      status: string;
      answered_on: string | null;
      lead_days: number | null;
      note: string | null;
      order_id: string | null;
      order_number: string | null;
      order_status: string | null;
    }[]
  >`
    SELECT a.id, a.vendor_id, v.name AS vendor_name, a.status, a.answered_on::text AS answered_on, a.lead_days,
           a.note, o.id AS order_id, o.number AS order_number, o.status AS order_status
      FROM app.rfq_vendors a
      JOIN app.vendors v ON v.tenant_id = a.tenant_id AND v.id = a.vendor_id
      LEFT JOIN app.purchase_orders o ON o.tenant_id = a.tenant_id AND o.id = a.purchase_order_id
     WHERE a.rfq_id = ${rfqId}::uuid
     ORDER BY lower(v.name), a.id`;
  const offers = await tx.$queryRaw<
    {
      rfq_vendor_id: string;
      rfq_line_id: string;
      price_minor: bigint;
      pack_size: string;
      pack_label: string | null;
    }[]
  >`
    SELECT f.rfq_vendor_id, f.rfq_line_id, f.price_minor, f.pack_size::text AS pack_size, f.pack_label
      FROM app.rfq_offers f
      JOIN app.rfq_vendors a ON a.tenant_id = f.tenant_id AND a.id = f.rfq_vendor_id
      JOIN app.rfq_lines l ON l.tenant_id = f.tenant_id AND l.id = f.rfq_line_id
     WHERE a.rfq_id = ${rfqId}::uuid
     ORDER BY l.position`;
  return rows.map((r) => ({
    id: r.id,
    vendorId: r.vendor_id,
    vendorName: r.vendor_name,
    status: r.status as RfqVendorStatus,
    answeredOn: r.answered_on,
    leadDays: r.lead_days,
    note: r.note,
    order:
      r.order_id && r.order_status
        ? { id: r.order_id, number: r.order_number, status: r.order_status as PurchaseOrderStatus }
        : null,
    offers: offers
      .filter((f) => f.rfq_vendor_id === r.id)
      .map((f) => ({
        lineId: f.rfq_line_id,
        priceMinor: Number(f.price_minor),
        packSize: plain(f.pack_size),
        packLabel: f.pack_label,
      })),
  }));
}

/** Requests for prices, newest first: one by its id (with its lines, vendors and answers), or those of a project or a state. */
export async function findRfqs(
  tx: TenantTx,
  filter: { id?: string; projectId?: string; status?: RfqStatus; limit?: number } = {},
): Promise<RfqRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "request id");
    where.push(Prisma.sql`r.id = ${filter.id}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`r.project_id = ${filter.projectId}::uuid`);
  }
  if (filter.status) where.push(Prisma.sql`r.status = ${filter.status}`);
  const limit = Math.min(Math.max(filter.limit ?? 200, 1), 500);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT r.id, r.number, r.status, r.project_id, p.name AS project_name, r.currency,
           r.needed_by::text AS needed_by, r.notes, r.created_at, r.created_by,
           (SELECT count(*)::int FROM app.rfq_lines l WHERE l.rfq_id = r.id) AS line_count,
           (SELECT count(*)::int FROM app.rfq_vendors a WHERE a.rfq_id = r.id) AS vendor_count,
           (SELECT count(*)::int FROM app.rfq_vendors a
             WHERE a.rfq_id = r.id AND a.status = 'answered') AS answered_count
      FROM app.rfqs r
      LEFT JOIN app.projects p ON p.tenant_id = r.tenant_id AND p.id = r.project_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY r.created_at DESC, r.id
     LIMIT ${limit}`;
  const out: RfqRow[] = [];
  for (const r of rows) {
    out.push({
      id: r.id,
      number: r.number,
      status: r.status as RfqStatus,
      projectId: r.project_id,
      projectName: r.project_name,
      currency: r.currency.trim(),
      neededBy: r.needed_by,
      notes: r.notes,
      createdAt: r.created_at,
      createdBy: r.created_by,
      lineCount: r.line_count,
      vendorCount: r.vendor_count,
      answeredCount: r.answered_count,
      lines: filter.id ? await linesOf(tx, r.id) : [],
      vendors: filter.id ? await vendorsOf(tx, r.id) : [],
    });
  }
  return out;
}

export interface RfqWrite {
  projectId: string | null;
  currency: string;
  neededBy: string | null;
  notes: string | null;
  lines: readonly { catalogItemId: string; description: string; unit: string; quantity: string }[];
  vendorIds: readonly string[];
}

/** Writes a request with the next number of its financial year, its lines and the vendors that are asked. */
export async function createRfq(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    period: string;
    number: (sequence: number) => string;
    rfq: RfqWrite;
  },
): Promise<{ id: string; number: string }> {
  assertUuid(o.tenantId, "tenant id");
  if (o.userId) assertUuid(o.userId, "user id");
  const w = o.rfq;
  if (w.projectId) assertUuid(w.projectId, "project id");
  const number = o.number(await nextCounter(tx, o.tenantId, RFQ_COUNTER_KEY, o.period));
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.rfqs (tenant_id, number, project_id, currency, needed_by, notes, created_by)
    VALUES (${o.tenantId}::uuid, ${number}, ${w.projectId}::uuid, ${w.currency}, ${w.neededBy}::date, ${w.notes},
            ${o.userId}::uuid)
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("createRfq: nothing was written");
  for (const [position, line] of w.lines.entries()) {
    assertUuid(line.catalogItemId, "item id");
    await tx.$executeRaw`
      INSERT INTO app.rfq_lines (tenant_id, rfq_id, position, catalog_item_id, description, unit, quantity,
                                 created_by)
      VALUES (${o.tenantId}::uuid, ${made.id}::uuid, ${position}, ${line.catalogItemId}::uuid,
              ${line.description}, ${line.unit}, ${line.quantity}::numeric, ${o.userId}::uuid)`;
  }
  for (const vendorId of w.vendorIds)
    await addRfqVendor(tx, { tenantId: o.tenantId, userId: o.userId, rfqId: made.id, vendorId });
  return { id: made.id, number };
}

/** Asks one more vendor. Null when it has been asked already. */
export async function addRfqVendor(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; rfqId: string; vendorId: string },
): Promise<{ id: string } | null> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.rfqId, "request id");
  assertUuid(o.vendorId, "vendor id");
  if (o.userId) assertUuid(o.userId, "user id");
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.rfq_vendors (tenant_id, rfq_id, vendor_id, created_by)
    VALUES (${o.tenantId}::uuid, ${o.rfqId}::uuid, ${o.vendorId}::uuid, ${o.userId}::uuid)
    ON CONFLICT (tenant_id, rfq_id, vendor_id) DO NOTHING
    RETURNING id`;
  return rows[0] ?? null;
}

/** Takes a vendor off a request, with its answer. False when it is not there or an order was made from its answer. */
export async function removeRfqVendor(tx: TenantTx, o: { rfqId: string; id: string }): Promise<boolean> {
  assertUuid(o.rfqId, "request id");
  assertUuid(o.id, "asked vendor id");
  const gone = await tx.$executeRaw`
    DELETE FROM app.rfq_vendors
     WHERE id = ${o.id}::uuid AND rfq_id = ${o.rfqId}::uuid AND purchase_order_id IS NULL`;
  return gone > 0;
}

export interface RfqAnswerWrite {
  status: "answered" | "declined";
  answeredOn: string;
  leadDays: number | null;
  note: string | null;
  offers: readonly { lineId: string; priceMinor: number; packSize: string; packLabel: string | null }[];
}

/**
 * Records a vendor's answer as a whole: what was there before is replaced. "not_found" when the vendor was not
 * asked on this request; "no_such_line" when a price is for a line the request does not have (the caller then
 * gives the whole step up).
 */
export async function answerRfq(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; rfqId: string; id: string; answer: RfqAnswerWrite },
): Promise<"ok" | "not_found" | "no_such_line"> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.rfqId, "request id");
  assertUuid(o.id, "asked vendor id");
  if (o.userId) assertUuid(o.userId, "user id");
  const a = o.answer;
  const changed = await tx.$executeRaw`
    UPDATE app.rfq_vendors
       SET status = ${a.status}, answered_on = ${a.answeredOn}::date, lead_days = ${a.leadDays}::int,
           note = ${a.note}
     WHERE id = ${o.id}::uuid AND rfq_id = ${o.rfqId}::uuid`;
  if (changed === 0) return "not_found";
  await tx.$executeRaw`DELETE FROM app.rfq_offers WHERE rfq_vendor_id = ${o.id}::uuid`;
  for (const offer of a.offers) {
    assertUuid(offer.lineId, "line id");
    const written = await tx.$executeRaw`
      INSERT INTO app.rfq_offers (tenant_id, rfq_vendor_id, rfq_line_id, price_minor, pack_size, pack_label,
                                  created_by)
      SELECT ${o.tenantId}::uuid, ${o.id}::uuid, l.id, ${offer.priceMinor}::bigint, ${offer.packSize}::numeric,
             ${offer.packLabel}, ${o.userId}::uuid
        FROM app.rfq_lines l
       WHERE l.id = ${offer.lineId}::uuid AND l.rfq_id = ${o.rfqId}::uuid`;
    if (written === 0) return "no_such_line";
  }
  return "ok";
}

/** Closes a request, or opens it again. False when it is not in the state it is moved from. */
export async function setRfqStatus(
  tx: TenantTx,
  o: { id: string; from: RfqStatus; to: RfqStatus },
): Promise<boolean> {
  assertUuid(o.id, "request id");
  const moved = await tx.$executeRaw`
    UPDATE app.rfqs SET status = ${o.to} WHERE id = ${o.id}::uuid AND status = ${o.from}`;
  return moved > 0;
}

/**
 * Notes the order that was made from an answer. False when an order made from it is still there (one that was
 * cancelled does not count: another can be made).
 */
export async function linkRfqOrder(
  tx: TenantTx,
  o: { rfqId: string; id: string; purchaseOrderId: string },
): Promise<boolean> {
  assertUuid(o.rfqId, "request id");
  assertUuid(o.id, "asked vendor id");
  assertUuid(o.purchaseOrderId, "purchase order id");
  const linked = await tx.$executeRaw`
    UPDATE app.rfq_vendors a
       SET purchase_order_id = ${o.purchaseOrderId}::uuid
     WHERE a.id = ${o.id}::uuid AND a.rfq_id = ${o.rfqId}::uuid
       AND (a.purchase_order_id IS NULL
            OR EXISTS (SELECT 1 FROM app.purchase_orders p
                        WHERE p.id = a.purchase_order_id AND p.status = 'cancelled'))`;
  return linked > 0;
}

/**
 * Removes a request with its answers. False when it is not there; "in_use" when an order was made from one of its
 * answers: it is then closed instead.
 */
export async function deleteRfq(tx: TenantTx, id: string): Promise<boolean | "in_use"> {
  assertUuid(id, "request id");
  const used = await tx.$queryRaw<{ used: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM app.rfq_vendors
                    WHERE rfq_id = ${id}::uuid AND purchase_order_id IS NOT NULL) AS used`;
  if (used[0]?.used) return "in_use";
  const gone = await tx.$executeRaw`DELETE FROM app.rfqs WHERE id = ${id}::uuid`;
  return gone > 0;
}
