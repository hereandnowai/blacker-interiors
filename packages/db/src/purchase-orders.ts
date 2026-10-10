import {
  contractValueSchema,
  type ContractValue,
  type PurchaseOrderStatus,
  type PurchaseTaxTreatment,
  type QuantityUnit,
} from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { nextCounter } from "./counters.js";
import { toPrefixQuery } from "./leads.js";

/**
 * Purchase orders (PRD M11, Phase 5 S4). This module stores and reads; the API works every amount out with
 * `packages/calc` and hands the figures in. An order is changed only while it is a draft; it gets its number when
 * it is ordered. Row-level security scopes every query to the tenant.
 */
export const PURCHASE_ORDER_COUNTER_KEY = "purchase_orders.counter";

export interface PurchaseOrderLineRow {
  id: string;
  catalogItemId: string;
  /** The item's name and unit as they were when the line was written. */
  description: string;
  unit: QuantityUnit;
  /** How many of the unit one pack holds, and how many packs; text with up to three decimals. */
  packSize: string;
  packLabel: string | null;
  packs: string;
  priceMinor: number;
  /** Percent, when the line's rate is not the default one. */
  taxRate: string | null;
  amountMinor: number;
  vendorCode: string | null;
}

/** What the order says about who buys from whom, kept when it is ordered. */
export interface PurchaseOrderDetails {
  buyer: { name: string; address: string | null; taxNumber: string | null };
  vendor: { name: string; address: string | null; taxNumber: string | null };
  deliverTo: string | null;
}

export interface PurchaseOrderRow {
  id: string;
  number: string | null;
  status: PurchaseOrderStatus;
  vendorId: string;
  vendorName: string;
  projectId: string | null;
  projectName: string | null;
  deliverTo: string | null;
  /** The place's name: a store's own, or the project's for a site. */
  deliverToName: string | null;
  currency: string;
  taxTreatment: PurchaseTaxTreatment;
  amounts: ContractValue;
  totalMinor: number;
  expectedOn: string | null;
  notes: string | null;
  orderDate: string | null;
  details: PurchaseOrderDetails | null;
  requestedAt: Date | null;
  requestedBy: string | null;
  returnedNote: string | null;
  approvedAt: Date | null;
  approvedBy: string | null;
  orderedAt: Date | null;
  orderedBy: string | null;
  cancelledAt: Date | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  closedAt: Date | null;
  closedBy: string | null;
  closeReason: string | null;
  createdAt: Date;
  createdBy: string | null;
  /** Only when one order is asked for by its id. */
  lines: PurchaseOrderLineRow[];
}

interface Raw {
  id: string;
  number: string | null;
  status: string;
  vendor_id: string;
  vendor_name: string;
  project_id: string | null;
  project_name: string | null;
  deliver_to: string | null;
  deliver_to_name: string | null;
  currency: string;
  tax_treatment: string;
  amounts: unknown;
  total_minor: bigint;
  expected_on: string | null;
  notes: string | null;
  order_date: string | null;
  details: PurchaseOrderDetails | null;
  requested_at: Date | null;
  requested_by: string | null;
  returned_note: string | null;
  approved_at: Date | null;
  approved_by: string | null;
  ordered_at: Date | null;
  ordered_by: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  closed_at: Date | null;
  closed_by: string | null;
  close_reason: string | null;
  created_at: Date;
  created_by: string | null;
}

/** "32.000" as "32", "2.500" as "2.5": a quantity as a person writes it. */
const plain = (value: string): string => (value.includes(".") ? value.replace(/\.?0+$/, "") : value);

const toRow = (r: Raw, lines: PurchaseOrderLineRow[]): PurchaseOrderRow => ({
  id: r.id,
  number: r.number,
  status: r.status as PurchaseOrderStatus,
  vendorId: r.vendor_id,
  vendorName: r.vendor_name,
  projectId: r.project_id,
  projectName: r.project_name,
  deliverTo: r.deliver_to,
  deliverToName: r.deliver_to_name,
  currency: r.currency.trim(),
  taxTreatment: r.tax_treatment as PurchaseTaxTreatment,
  amounts: contractValueSchema.parse(r.amounts),
  totalMinor: Number(r.total_minor),
  expectedOn: r.expected_on,
  notes: r.notes,
  orderDate: r.order_date,
  details: r.details,
  requestedAt: r.requested_at,
  requestedBy: r.requested_by,
  returnedNote: r.returned_note,
  approvedAt: r.approved_at,
  approvedBy: r.approved_by,
  orderedAt: r.ordered_at,
  orderedBy: r.ordered_by,
  cancelledAt: r.cancelled_at,
  cancelledBy: r.cancelled_by,
  cancelReason: r.cancel_reason,
  closedAt: r.closed_at,
  closedBy: r.closed_by,
  closeReason: r.close_reason,
  createdAt: r.created_at,
  createdBy: r.created_by,
  lines,
});

async function linesOf(tx: TenantTx, orderId: string): Promise<PurchaseOrderLineRow[]> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      catalog_item_id: string;
      description: string;
      unit: string;
      pack_size: string;
      pack_label: string | null;
      packs: string;
      price_minor: bigint;
      tax_rate: string | null;
      amount_minor: bigint;
      vendor_code: string | null;
    }[]
  >`
    SELECT id, catalog_item_id, description, unit, pack_size::text AS pack_size, pack_label,
           packs::text AS packs, price_minor, tax_rate::text AS tax_rate, amount_minor, vendor_code
      FROM app.purchase_order_lines
     WHERE purchase_order_id = ${orderId}::uuid
     ORDER BY position`;
  return rows.map((r) => ({
    id: r.id,
    catalogItemId: r.catalog_item_id,
    description: r.description,
    unit: r.unit as QuantityUnit,
    packSize: plain(r.pack_size),
    packLabel: r.pack_label,
    packs: plain(r.packs),
    priceMinor: Number(r.price_minor),
    taxRate: r.tax_rate === null ? null : plain(r.tax_rate),
    amountMinor: Number(r.amount_minor),
    vendorCode: r.vendor_code,
  }));
}

/**
 * Purchase orders, newest first: one by its id (with its lines), or those of a vendor, a project or a state, or
 * found by words of their number or the vendor's name.
 */
export async function findPurchaseOrders(
  tx: TenantTx,
  filter: {
    id?: string;
    vendorId?: string;
    projectId?: string;
    statuses?: readonly PurchaseOrderStatus[];
    q?: string;
    limit?: number;
  } = {},
): Promise<PurchaseOrderRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.id) {
    assertUuid(filter.id, "purchase order id");
    where.push(Prisma.sql`o.id = ${filter.id}::uuid`);
  }
  if (filter.vendorId) {
    assertUuid(filter.vendorId, "vendor id");
    where.push(Prisma.sql`o.vendor_id = ${filter.vendorId}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`o.project_id = ${filter.projectId}::uuid`);
  }
  if (filter.statuses && filter.statuses.length > 0)
    where.push(Prisma.sql`o.status IN (${Prisma.join([...filter.statuses])})`);
  const text = filter.q?.trim();
  if (text) {
    const prefix = toPrefixQuery(text);
    where.push(
      Prisma.sql`(${prefix ? Prisma.sql`v.search @@ to_tsquery('simple', ${prefix})` : Prisma.sql`false`}
                  OR lower(o.number) LIKE ${`%${text.toLowerCase().replace(/[%_\\]/g, "")}%`})`,
    );
  }
  const limit = Math.min(Math.max(filter.limit ?? 200, 1), 500);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT o.id, o.number, o.status, o.vendor_id, v.name AS vendor_name, o.project_id, p.name AS project_name,
           o.deliver_to, coalesce(lp.name, l.name) AS deliver_to_name, o.currency, o.tax_treatment, o.amounts,
           o.total_minor, o.expected_on::text AS expected_on, o.notes, o.order_date::text AS order_date,
           o.details, o.requested_at, o.requested_by, o.returned_note, o.approved_at, o.approved_by,
           o.ordered_at, o.ordered_by, o.cancelled_at, o.cancelled_by, o.cancel_reason, o.closed_at, o.closed_by,
           o.close_reason, o.created_at, o.created_by
      FROM app.purchase_orders o
      JOIN app.vendors v ON v.tenant_id = o.tenant_id AND v.id = o.vendor_id
      LEFT JOIN app.projects p ON p.tenant_id = o.tenant_id AND p.id = o.project_id
      LEFT JOIN app.stock_locations l ON l.tenant_id = o.tenant_id AND l.id = o.deliver_to
      LEFT JOIN app.projects lp ON lp.tenant_id = l.tenant_id AND lp.id = l.project_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY o.created_at DESC, o.id
     LIMIT ${limit}`;
  const one = filter.id ? rows[0] : undefined;
  if (one) return [toRow(one, await linesOf(tx, one.id))];
  return rows.map((r) => toRow(r, []));
}

/** A line with what the engine made of it. */
export interface PurchaseOrderLineWrite {
  catalogItemId: string;
  description: string;
  unit: string;
  packSize: string;
  packLabel: string | null;
  packs: string;
  priceMinor: number;
  taxRate: string | null;
  amountMinor: number;
  vendorCode: string | null;
}

export interface PurchaseOrderWrite {
  vendorId: string;
  projectId: string | null;
  deliverTo: string | null;
  currency: string;
  taxTreatment: PurchaseTaxTreatment;
  amounts: ContractValue;
  expectedOn: string | null;
  notes: string | null;
  lines: readonly PurchaseOrderLineWrite[];
}

async function writeLines(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; orderId: string; lines: readonly PurchaseOrderLineWrite[] },
): Promise<void> {
  await tx.$executeRaw`DELETE FROM app.purchase_order_lines WHERE purchase_order_id = ${o.orderId}::uuid`;
  for (const [position, line] of o.lines.entries()) {
    assertUuid(line.catalogItemId, "item id");
    await tx.$executeRaw`
      INSERT INTO app.purchase_order_lines (tenant_id, purchase_order_id, position, catalog_item_id, description,
                                            unit, pack_size, pack_label, packs, price_minor, tax_rate,
                                            amount_minor, vendor_code, created_by)
      VALUES (${o.tenantId}::uuid, ${o.orderId}::uuid, ${position}, ${line.catalogItemId}::uuid,
              ${line.description}, ${line.unit}, ${line.packSize}::numeric, ${line.packLabel},
              ${line.packs}::numeric, ${line.priceMinor}::bigint, ${line.taxRate}::numeric,
              ${line.amountMinor}::bigint, ${line.vendorCode}, ${o.userId}::uuid)`;
  }
}

/** Writes an order in draft. */
export async function createPurchaseOrder(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; order: PurchaseOrderWrite },
): Promise<{ id: string }> {
  assertUuid(o.tenantId, "tenant id");
  if (o.userId) assertUuid(o.userId, "user id");
  const w = o.order;
  assertUuid(w.vendorId, "vendor id");
  if (w.projectId) assertUuid(w.projectId, "project id");
  if (w.deliverTo) assertUuid(w.deliverTo, "location id");
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.purchase_orders (tenant_id, vendor_id, project_id, deliver_to, currency, tax_treatment,
                                     amounts, total_minor, expected_on, notes, created_by)
    VALUES (${o.tenantId}::uuid, ${w.vendorId}::uuid, ${w.projectId}::uuid, ${w.deliverTo}::uuid, ${w.currency},
            ${w.taxTreatment}, ${JSON.stringify(w.amounts)}::jsonb, ${w.amounts.totalMinor}::bigint,
            ${w.expectedOn}::date, ${w.notes}, ${o.userId}::uuid)
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("createPurchaseOrder: nothing was written");
  await writeLines(tx, { tenantId: o.tenantId, userId: o.userId, orderId: made.id, lines: w.lines });
  return made;
}

/** Rewrites an order that is still a draft, as a whole. False when it is not a draft (any more). */
export async function updatePurchaseOrder(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; id: string; order: PurchaseOrderWrite },
): Promise<boolean> {
  assertUuid(o.id, "purchase order id");
  const w = o.order;
  assertUuid(w.vendorId, "vendor id");
  if (w.projectId) assertUuid(w.projectId, "project id");
  if (w.deliverTo) assertUuid(w.deliverTo, "location id");
  const changed = await tx.$executeRaw`
    UPDATE app.purchase_orders
       SET vendor_id = ${w.vendorId}::uuid, project_id = ${w.projectId}::uuid, deliver_to = ${w.deliverTo}::uuid,
           currency = ${w.currency}, tax_treatment = ${w.taxTreatment},
           amounts = ${JSON.stringify(w.amounts)}::jsonb, total_minor = ${w.amounts.totalMinor}::bigint,
           expected_on = ${w.expectedOn}::date, notes = ${w.notes}
     WHERE id = ${o.id}::uuid AND status = 'draft'`;
  if (changed === 0) return false;
  await writeLines(tx, { tenantId: o.tenantId, userId: o.userId, orderId: o.id, lines: w.lines });
  return true;
}

/** Removes an order that never went out. False when it is not a draft (any more). */
export async function deletePurchaseOrder(tx: TenantTx, id: string): Promise<boolean> {
  assertUuid(id, "purchase order id");
  const gone =
    await tx.$executeRaw`DELETE FROM app.purchase_orders WHERE id = ${id}::uuid AND status = 'draft'`;
  return gone > 0;
}

/** Sends a draft for approval. False when it is not a draft. */
export async function requestPurchaseApproval(
  tx: TenantTx,
  o: { id: string; userId: string | null },
): Promise<boolean> {
  assertUuid(o.id, "purchase order id");
  if (o.userId) assertUuid(o.userId, "user id");
  const moved = await tx.$executeRaw`
    UPDATE app.purchase_orders
       SET status = 'awaiting_approval', requested_at = now(), requested_by = ${o.userId}::uuid,
           returned_note = NULL
     WHERE id = ${o.id}::uuid AND status = 'draft'`;
  return moved > 0;
}

/** Sends an order that waits for approval back to its author, with the reason. False when it is not waiting. */
export async function returnPurchaseOrder(tx: TenantTx, o: { id: string; note: string }): Promise<boolean> {
  assertUuid(o.id, "purchase order id");
  const moved = await tx.$executeRaw`
    UPDATE app.purchase_orders
       SET status = 'draft', returned_note = ${o.note}
     WHERE id = ${o.id}::uuid AND status = 'awaiting_approval'`;
  return moved > 0;
}

/**
 * Orders: the order gets the next number of its financial year, its date, and what it says about the buyer and
 * the vendor, and from here on does not change. From a draft, or from one that waits for approval (`approved`
 * then records who approved it). Null when it is in neither state.
 */
export async function placePurchaseOrder(
  tx: TenantTx,
  o: {
    tenantId: string;
    id: string;
    userId: string | null;
    from: readonly ("draft" | "awaiting_approval")[];
    approved: boolean;
    period: string;
    number: (sequence: number) => string;
    orderDate: string;
    details: PurchaseOrderDetails;
  },
): Promise<{ number: string } | null> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.id, "purchase order id");
  if (o.userId) assertUuid(o.userId, "user id");
  // The order is locked first, so that two people placing it at once take one number between them.
  const waiting = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM app.purchase_orders
     WHERE id = ${o.id}::uuid AND status IN (${Prisma.join([...o.from])}) FOR UPDATE`;
  if (!waiting[0]) return null;
  const number = o.number(await nextCounter(tx, o.tenantId, PURCHASE_ORDER_COUNTER_KEY, o.period));
  await tx.$executeRaw`
    UPDATE app.purchase_orders
       SET status = 'ordered', number = ${number}, order_date = ${o.orderDate}::date,
           details = ${JSON.stringify(o.details)}::jsonb, ordered_at = now(), ordered_by = ${o.userId}::uuid,
           approved_at = CASE WHEN ${o.approved} THEN now() ELSE approved_at END,
           approved_by = CASE WHEN ${o.approved} THEN ${o.userId}::uuid ELSE approved_by END
     WHERE id = ${o.id}::uuid`;
  return { number };
}

/** Cancels an order that is in one of the states in `from`, with the reason. False when it is in none of them. */
export async function cancelPurchaseOrder(
  tx: TenantTx,
  o: { id: string; from: readonly PurchaseOrderStatus[]; userId: string | null; reason: string },
): Promise<boolean> {
  assertUuid(o.id, "purchase order id");
  if (o.userId) assertUuid(o.userId, "user id");
  const cancelled = await tx.$executeRaw`
    UPDATE app.purchase_orders
       SET status = 'cancelled', cancelled_at = now(), cancelled_by = ${o.userId}::uuid, cancel_reason = ${o.reason}
     WHERE id = ${o.id}::uuid AND status IN (${Prisma.join([...o.from])})`;
  return cancelled > 0;
}
