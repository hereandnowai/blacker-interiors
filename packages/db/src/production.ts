import type { ProductionStage } from "@designos/config";
import { assertUuid, Prisma, type TenantTx } from "./client.js";
import { nextCounter } from "./counters.js";

/**
 * Production orders (PRD M12, Phase 5 S6): a job on the factory floor for a project, the stage it is at, who
 * moved it when, and its cut list. This module stores and reads; the API decides which moves are allowed.
 * Row-level security scopes every query to the tenant.
 */
export const PRODUCTION_ORDER_COUNTER_KEY = "production_orders.counter";

export interface ProductionItemRow {
  id: string;
  description: string;
  /** Text with up to three decimals. */
  quantity: string;
  unit: string;
}

export interface ProductionEventRow {
  id: string;
  fromStage: ProductionStage;
  toStage: ProductionStage;
  note: string | null;
  at: Date;
  by: string | null;
  /** The person's name as it is now; null when they are no longer a member. */
  byName: string | null;
}

export interface CutListPartRow {
  id: string;
  part: string;
  /** Millimetres, as text with up to three decimals. */
  lengthMm: string;
  widthMm: string;
  thicknessMm: string;
  quantity: number;
  material: string;
  bandLong: number;
  bandShort: number;
}

export interface ProductionOrderRow {
  id: string;
  number: string;
  projectId: string;
  projectName: string;
  clientName: string | null;
  title: string;
  stage: ProductionStage;
  dueOn: string | null;
  notes: string | null;
  contractId: string | null;
  contractNumber: string | null;
  paymentLine: number | null;
  paymentLabel: string | null;
  startedAt: Date | null;
  dispatchedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  createdBy: string | null;
  /** Only when one order is asked for by its id. */
  items: ProductionItemRow[];
  events: ProductionEventRow[];
  parts: CutListPartRow[];
}

interface Raw {
  id: string;
  number: string;
  project_id: string;
  project_name: string;
  client_name: string | null;
  title: string;
  stage: string;
  due_on: string | null;
  notes: string | null;
  contract_id: string | null;
  contract_number: string | null;
  payment_line: number | null;
  payment_label: string | null;
  started_at: Date | null;
  dispatched_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  created_at: Date;
  created_by: string | null;
}

/** "32.000" as "32", "2.500" as "2.5": a quantity as a person writes it. */
const plain = (value: string): string => (value.includes(".") ? value.replace(/\.?0+$/, "") : value);

async function itemsOf(tx: TenantTx, id: string): Promise<ProductionItemRow[]> {
  const rows = await tx.$queryRaw<{ id: string; description: string; quantity: string; unit: string }[]>`
    SELECT id, description, quantity::text AS quantity, unit
      FROM app.production_order_items
     WHERE production_order_id = ${id}::uuid
     ORDER BY position`;
  return rows.map((r) => ({ ...r, quantity: plain(r.quantity) }));
}

async function eventsOf(tx: TenantTx, id: string): Promise<ProductionEventRow[]> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      from_stage: string;
      to_stage: string;
      note: string | null;
      created_at: Date;
      created_by: string | null;
      by_name: string | null;
    }[]
  >`
    SELECT e.id, e.from_stage, e.to_stage, e.note, e.created_at, e.created_by,
           coalesce(u.display_name, u.email) AS by_name
      FROM app.production_stage_events e
      LEFT JOIN app.memberships m ON m.tenant_id = e.tenant_id AND m.user_id = e.created_by
      LEFT JOIN platform.users u ON u.id = m.user_id
     WHERE e.production_order_id = ${id}::uuid
     ORDER BY e.created_at, e.id`;
  return rows.map((r) => ({
    id: r.id,
    fromStage: r.from_stage as ProductionStage,
    toStage: r.to_stage as ProductionStage,
    note: r.note,
    at: r.created_at,
    by: r.created_by,
    byName: r.by_name,
  }));
}

/** The cut list of a production order, in its own order. */
export async function findCutList(tx: TenantTx, productionOrderId: string): Promise<CutListPartRow[]> {
  assertUuid(productionOrderId, "production order id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      part: string;
      length_mm: string;
      width_mm: string;
      thickness_mm: string;
      quantity: number;
      material: string;
      band_long: number;
      band_short: number;
    }[]
  >`
    SELECT id, part, length_mm::text AS length_mm, width_mm::text AS width_mm,
           thickness_mm::text AS thickness_mm, quantity, material, band_long, band_short
      FROM app.cut_list_parts
     WHERE production_order_id = ${productionOrderId}::uuid
     ORDER BY position`;
  return rows.map((r) => ({
    id: r.id,
    part: r.part,
    lengthMm: plain(r.length_mm),
    widthMm: plain(r.width_mm),
    thicknessMm: plain(r.thickness_mm),
    quantity: r.quantity,
    material: r.material,
    bandLong: r.band_long,
    bandShort: r.band_short,
  }));
}

/**
 * Production orders, newest first: one by its id (with what is made, its history and its cut list), or those of
 * a project, a contract or a stage. `open` leaves out what has gone out or was given up.
 */
export async function findProductionOrders(
  tx: TenantTx,
  filter: {
    id?: string;
    projectId?: string;
    contractId?: string;
    stage?: ProductionStage;
    open?: boolean;
    /** The record-level rule: only orders of the projects this person is on. */
    memberUserId?: string;
    limit?: number;
  } = {},
): Promise<ProductionOrderRow[]> {
  const where: Prisma.Sql[] = [Prisma.sql`true`];
  if (filter.memberUserId) {
    assertUuid(filter.memberUserId, "user id");
    where.push(Prisma.sql`EXISTS (SELECT 1 FROM app.project_members pm
                                   WHERE pm.tenant_id = o.tenant_id AND pm.project_id = o.project_id
                                     AND pm.user_id = ${filter.memberUserId}::uuid)`);
  }
  if (filter.id) {
    assertUuid(filter.id, "production order id");
    where.push(Prisma.sql`o.id = ${filter.id}::uuid`);
  }
  if (filter.projectId) {
    assertUuid(filter.projectId, "project id");
    where.push(Prisma.sql`o.project_id = ${filter.projectId}::uuid`);
  }
  if (filter.contractId) {
    assertUuid(filter.contractId, "contract id");
    where.push(Prisma.sql`o.contract_id = ${filter.contractId}::uuid`);
  }
  if (filter.stage) where.push(Prisma.sql`o.stage = ${filter.stage}`);
  if (filter.open) where.push(Prisma.sql`o.stage NOT IN ('dispatched','cancelled')`);
  const limit = Math.min(Math.max(filter.limit ?? 200, 1), 500);
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT o.id, o.number, o.project_id, p.name AS project_name, cl.name AS client_name, o.title, o.stage,
           o.due_on::text AS due_on, o.notes, o.contract_id, c.number AS contract_number, o.payment_line,
           o.payment_label, o.started_at, o.dispatched_at, o.cancelled_at, o.cancel_reason, o.created_at,
           o.created_by
      FROM app.production_orders o
      JOIN app.projects p ON p.tenant_id = o.tenant_id AND p.id = o.project_id
      LEFT JOIN app.clients cl ON cl.tenant_id = p.tenant_id AND cl.id = p.client_id
      LEFT JOIN app.contracts c ON c.tenant_id = o.tenant_id AND c.id = o.contract_id
     WHERE ${Prisma.join(where, " AND ")}
     ORDER BY o.created_at DESC, o.id
     LIMIT ${limit}`;
  const out: ProductionOrderRow[] = [];
  for (const r of rows) {
    out.push({
      id: r.id,
      number: r.number,
      projectId: r.project_id,
      projectName: r.project_name,
      clientName: r.client_name,
      title: r.title,
      stage: r.stage as ProductionStage,
      dueOn: r.due_on,
      notes: r.notes,
      contractId: r.contract_id,
      contractNumber: r.contract_number,
      paymentLine: r.payment_line,
      paymentLabel: r.payment_label,
      startedAt: r.started_at,
      dispatchedAt: r.dispatched_at,
      cancelledAt: r.cancelled_at,
      cancelReason: r.cancel_reason,
      createdAt: r.created_at,
      createdBy: r.created_by,
      items: filter.id ? await itemsOf(tx, r.id) : [],
      events: filter.id ? await eventsOf(tx, r.id) : [],
      parts: filter.id ? await findCutList(tx, r.id) : [],
    });
  }
  return out;
}

export interface ProductionOrderWrite {
  projectId: string;
  title: string;
  dueOn: string | null;
  notes: string | null;
  contractId: string | null;
  paymentLine: number | null;
  paymentLabel: string | null;
  items: readonly { description: string; quantity: string; unit: string }[];
}

async function writeItems(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; id: string; items: ProductionOrderWrite["items"] },
): Promise<void> {
  await tx.$executeRaw`DELETE FROM app.production_order_items WHERE production_order_id = ${o.id}::uuid`;
  for (const [position, item] of o.items.entries())
    await tx.$executeRaw`
      INSERT INTO app.production_order_items (tenant_id, production_order_id, position, description, quantity,
                                              unit, created_by)
      VALUES (${o.tenantId}::uuid, ${o.id}::uuid, ${position}, ${item.description}, ${item.quantity}::numeric,
              ${item.unit}, ${o.userId}::uuid)`;
}

/** Writes a production order, planned, with the next number of its financial year. */
export async function createProductionOrder(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    period: string;
    number: (sequence: number) => string;
    order: ProductionOrderWrite;
  },
): Promise<{ id: string; number: string }> {
  assertUuid(o.tenantId, "tenant id");
  if (o.userId) assertUuid(o.userId, "user id");
  const w = o.order;
  assertUuid(w.projectId, "project id");
  if (w.contractId) assertUuid(w.contractId, "contract id");
  const number = o.number(await nextCounter(tx, o.tenantId, PRODUCTION_ORDER_COUNTER_KEY, o.period));
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.production_orders (tenant_id, number, project_id, title, due_on, notes, contract_id,
                                       payment_line, payment_label, created_by)
    VALUES (${o.tenantId}::uuid, ${number}, ${w.projectId}::uuid, ${w.title}, ${w.dueOn}::date, ${w.notes},
            ${w.contractId}::uuid, ${w.paymentLine}::int, ${w.paymentLabel}, ${o.userId}::uuid)
    RETURNING id`;
  const made = rows[0];
  if (!made) throw new Error("createProductionOrder: nothing was written");
  await writeItems(tx, { tenantId: o.tenantId, userId: o.userId, id: made.id, items: w.items });
  return { id: made.id, number };
}

/**
 * Rewrites a production order as a whole while it is on the floor or still planned. Its project stays. False
 * when it has gone out or was given up.
 */
export async function updateProductionOrder(
  tx: TenantTx,
  o: { tenantId: string; userId: string | null; id: string; order: Omit<ProductionOrderWrite, "projectId"> },
): Promise<boolean> {
  assertUuid(o.id, "production order id");
  const w = o.order;
  if (w.contractId) assertUuid(w.contractId, "contract id");
  const changed = await tx.$executeRaw`
    UPDATE app.production_orders
       SET title = ${w.title}, due_on = ${w.dueOn}::date, notes = ${w.notes}, contract_id = ${w.contractId}::uuid,
           payment_line = ${w.paymentLine}::int, payment_label = ${w.paymentLabel}
     WHERE id = ${o.id}::uuid AND stage NOT IN ('dispatched','cancelled')`;
  if (changed === 0) return false;
  await writeItems(tx, { tenantId: o.tenantId, userId: o.userId, id: o.id, items: w.items });
  return true;
}

/**
 * Moves a production order from the stage it is believed to be at to another, and keeps who did it and why.
 * False when it is not at that stage (any more): two people moving it at once move it once.
 */
export async function moveProductionOrder(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    id: string;
    from: ProductionStage;
    to: ProductionStage;
    note: string | null;
  },
): Promise<boolean> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.id, "production order id");
  if (o.userId) assertUuid(o.userId, "user id");
  const moved = await tx.$executeRaw`
    UPDATE app.production_orders
       SET stage = ${o.to},
           started_at = CASE WHEN ${o.from} = 'planned' THEN now() ELSE started_at END,
           dispatched_at = CASE WHEN ${o.to} = 'dispatched' THEN now() ELSE NULL END,
           dispatched_by = CASE WHEN ${o.to} = 'dispatched' THEN ${o.userId}::uuid ELSE NULL END,
           cancelled_at = CASE WHEN ${o.to} = 'cancelled' THEN now() ELSE NULL END,
           cancelled_by = CASE WHEN ${o.to} = 'cancelled' THEN ${o.userId}::uuid ELSE NULL END,
           cancel_reason = CASE WHEN ${o.to} = 'cancelled' THEN ${o.note} ELSE NULL END
     WHERE id = ${o.id}::uuid AND stage = ${o.from}`;
  if (moved === 0) return false;
  await tx.$executeRaw`
    INSERT INTO app.production_stage_events (tenant_id, production_order_id, from_stage, to_stage, note,
                                             created_by)
    VALUES (${o.tenantId}::uuid, ${o.id}::uuid, ${o.from}, ${o.to}, ${o.note}, ${o.userId}::uuid)`;
  return true;
}

/**
 * Removes a production order that was never started. False when it is not there or not planned (any more);
 * "in_use" when materials were issued for it, which the stock ledger keeps: it is then cancelled instead.
 */
export async function deleteProductionOrder(tx: TenantTx, id: string): Promise<boolean | "in_use"> {
  assertUuid(id, "production order id");
  const used = await tx.$queryRaw<{ used: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM app.stock_movements
                    WHERE ref_type = 'production_order' AND ref_id = ${id}::uuid) AS used`;
  if (used[0]?.used) return "in_use";
  const gone = await tx.$executeRaw`
    DELETE FROM app.production_orders WHERE id = ${id}::uuid AND stage = 'planned'`;
  return gone > 0;
}

/** Replaces the cut list of a production order as a whole. */
export async function setCutList(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    productionOrderId: string;
    parts: readonly Omit<CutListPartRow, "id">[];
  },
): Promise<void> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.productionOrderId, "production order id");
  if (o.userId) assertUuid(o.userId, "user id");
  await tx.$executeRaw`DELETE FROM app.cut_list_parts WHERE production_order_id = ${o.productionOrderId}::uuid`;
  for (const [position, part] of o.parts.entries())
    await tx.$executeRaw`
      INSERT INTO app.cut_list_parts (tenant_id, production_order_id, position, part, length_mm, width_mm,
                                      thickness_mm, quantity, material, band_long, band_short, created_by)
      VALUES (${o.tenantId}::uuid, ${o.productionOrderId}::uuid, ${position}, ${part.part},
              ${part.lengthMm}::numeric, ${part.widthMm}::numeric, ${part.thicknessMm}::numeric,
              ${part.quantity}::int, ${part.material}, ${part.bandLong}::smallint, ${part.bandShort}::smallint,
              ${o.userId}::uuid)`;
}

export interface ProductionMaterialRow {
  catalogItemId: string;
  name: string;
  unit: string;
  /** What went to the job less what came back from it; text with up to three decimals. */
  quantity: string;
}

/** The materials issued for a production order, added up by the database: issues less what came back. */
export async function productionMaterials(
  tx: TenantTx,
  productionOrderId: string,
): Promise<ProductionMaterialRow[]> {
  assertUuid(productionOrderId, "production order id");
  const rows = await tx.$queryRaw<
    { catalog_item_id: string; name: string; unit: string; quantity: string }[]
  >`
    SELECT m.catalog_item_id, i.name, i.unit, (-sum(m.quantity))::text AS quantity
      FROM app.stock_movements m
      JOIN app.catalog_items i ON i.tenant_id = m.tenant_id AND i.id = m.catalog_item_id
     WHERE m.ref_type = 'production_order' AND m.ref_id = ${productionOrderId}::uuid
     GROUP BY m.catalog_item_id, i.name, i.unit
    HAVING sum(m.quantity) <> 0
     ORDER BY lower(i.name), m.catalog_item_id`;
  return rows.map((r) => ({
    catalogItemId: r.catalog_item_id,
    name: r.name,
    unit: r.unit,
    quantity: plain(r.quantity),
  }));
}
