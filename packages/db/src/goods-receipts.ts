import type { PurchaseOrderStatus, QuantityUnit } from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";
import { nextCounter } from "./counters.js";
import { recordStockMovement, type StockRefusal } from "./stock.js";

/**
 * Goods received and goods returned (PRD M11, Phase 5 S5). A receipt says how many packs of which lines of a
 * purchase order arrived, and where they went; a return says what went back to the vendor. Each line writes a
 * movement into the stock ledger, and the order's state follows from what has arrived. Quantities in the item's
 * own unit are handed in by the caller, who has them from `packages/calc`. Row-level security scopes every query
 * to the tenant.
 */
export const GOODS_RECEIPT_COUNTER_KEY = "goods_receipts.counter";

/** "32.000" as "32", "2.500" as "2.5": a quantity as a person writes it. */
const plain = (value: string): string => (value.includes(".") ? value.replace(/\.?0+$/, "") : value);

export interface GoodsReceiptRow {
  id: string;
  number: string;
  kind: "receipt" | "return";
  purchaseOrderId: string;
  locationId: string;
  locationName: string;
  receivedOn: string;
  vendorBillNumber: string | null;
  vendorBillDate: string | null;
  note: string | null;
  createdAt: Date;
  createdBy: string | null;
  lines: {
    purchaseOrderLineId: string;
    catalogItemId: string;
    description: string;
    unit: QuantityUnit;
    packs: string;
    /** In the item's own unit. */
    quantity: string;
  }[];
}

/** What was received and returned against an order, oldest first, with the lines of each. */
export async function findGoodsReceipts(tx: TenantTx, purchaseOrderId: string): Promise<GoodsReceiptRow[]> {
  assertUuid(purchaseOrderId, "purchase order id");
  const rows = await tx.$queryRaw<
    {
      id: string;
      number: string;
      kind: string;
      location_id: string;
      location_name: string;
      received_on: string;
      vendor_bill_number: string | null;
      vendor_bill_date: string | null;
      note: string | null;
      created_at: Date;
      created_by: string | null;
    }[]
  >`
    SELECT g.id, g.number, g.kind, g.location_id, coalesce(p.name, l.name) AS location_name,
           g.received_on::text AS received_on, g.vendor_bill_number, g.vendor_bill_date::text AS vendor_bill_date,
           g.note, g.created_at, g.created_by
      FROM app.goods_receipts g
      JOIN app.stock_locations l ON l.tenant_id = g.tenant_id AND l.id = g.location_id
      LEFT JOIN app.projects p ON p.tenant_id = l.tenant_id AND p.id = l.project_id
     WHERE g.purchase_order_id = ${purchaseOrderId}::uuid
     ORDER BY g.created_at, g.id`;
  const lines = await tx.$queryRaw<
    {
      goods_receipt_id: string;
      purchase_order_line_id: string;
      catalog_item_id: string;
      description: string;
      unit: string;
      packs: string;
      quantity: string;
    }[]
  >`
    SELECT r.goods_receipt_id, r.purchase_order_line_id, r.catalog_item_id, o.description, o.unit,
           r.packs::text AS packs, r.quantity::text AS quantity
      FROM app.goods_receipt_lines r
      JOIN app.goods_receipts g ON g.tenant_id = r.tenant_id AND g.id = r.goods_receipt_id
      JOIN app.purchase_order_lines o ON o.tenant_id = r.tenant_id AND o.id = r.purchase_order_line_id
     WHERE g.purchase_order_id = ${purchaseOrderId}::uuid
     ORDER BY o.position`;
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    kind: r.kind as GoodsReceiptRow["kind"],
    purchaseOrderId,
    locationId: r.location_id,
    locationName: r.location_name,
    receivedOn: r.received_on,
    vendorBillNumber: r.vendor_bill_number,
    vendorBillDate: r.vendor_bill_date,
    note: r.note,
    createdAt: r.created_at,
    createdBy: r.created_by,
    lines: lines
      .filter((l) => l.goods_receipt_id === r.id)
      .map((l) => ({
        purchaseOrderLineId: l.purchase_order_line_id,
        catalogItemId: l.catalog_item_id,
        description: l.description,
        unit: l.unit as QuantityUnit,
        packs: plain(l.packs),
        quantity: plain(l.quantity),
      })),
  }));
}

/** Per line of an order: the packs that have arrived, with what went back taken off. */
export async function receivedPacks(tx: TenantTx, purchaseOrderId: string): Promise<Map<string, string>> {
  assertUuid(purchaseOrderId, "purchase order id");
  const rows = await tx.$queryRaw<{ id: string; received: string }[]>`
    SELECT o.id,
           coalesce(sum(CASE g.kind WHEN 'receipt' THEN r.packs WHEN 'return' THEN -r.packs END), 0)::text AS received
      FROM app.purchase_order_lines o
      LEFT JOIN app.goods_receipt_lines r ON r.tenant_id = o.tenant_id AND r.purchase_order_line_id = o.id
      LEFT JOIN app.goods_receipts g ON g.tenant_id = r.tenant_id AND g.id = r.goods_receipt_id
     WHERE o.purchase_order_id = ${purchaseOrderId}::uuid
     GROUP BY o.id`;
  return new Map(rows.map((r) => [r.id, plain(r.received)]));
}

export interface GoodsLineWrite {
  /** The line of the order. */
  lineId: string;
  packs: string;
  /** The packs in the item's own unit, as the engine made them. */
  quantity: string;
  /** What one unit costs at the order's price: kept on the stock movement of a receipt. */
  unitCostMinor: number;
}

export type GoodsRefusal = StockRefusal | "order_wrong_state" | "no_such_line" | "too_many";

/**
 * Writes a receipt or a return against an order: its number, a movement in the stock ledger for each line, and
 * the order's new state. A receipt takes at most what is still to come of a line; a return at most what has
 * arrived of it. On a refusal the caller must end its transaction without committing: some of it may be written.
 */
export async function recordGoods(
  tx: TenantTx,
  o: {
    tenantId: string;
    userId: string | null;
    kind: "receipt" | "return";
    purchaseOrderId: string;
    locationId: string;
    receivedOn: string;
    period: string;
    number: (sequence: number) => string;
    currency: string;
    vendorBillNumber?: string | null;
    vendorBillDate?: string | null;
    note?: string | null;
    lines: readonly GoodsLineWrite[];
  },
): Promise<{ id: string; number: string; status: PurchaseOrderStatus } | GoodsRefusal> {
  assertUuid(o.tenantId, "tenant id");
  assertUuid(o.purchaseOrderId, "purchase order id");
  assertUuid(o.locationId, "location id");
  if (o.userId) assertUuid(o.userId, "user id");
  for (const line of o.lines) assertUuid(line.lineId, "order line id");
  // The order is taken first, so that two deliveries recorded at once are counted one after the other.
  const orders = await tx.$queryRaw<{ status: string; project_id: string | null }[]>`
    SELECT status, project_id FROM app.purchase_orders WHERE id = ${o.purchaseOrderId}::uuid FOR UPDATE`;
  const order = orders[0];
  const open = o.kind === "receipt" ? ["ordered", "part_received"] : ["part_received", "received", "closed"];
  if (!order || !open.includes(order.status)) return "order_wrong_state";

  const lines: { id: string; catalog_item_id: string }[] = [];
  for (const line of o.lines) {
    const found = await tx.$queryRaw<{ id: string; catalog_item_id: string; fits: boolean }[]>`
      SELECT l.id, l.catalog_item_id,
             CASE WHEN ${o.kind} = 'receipt'
                  THEN x.received + ${line.packs}::numeric <= l.packs
                  ELSE ${line.packs}::numeric <= x.received END AS fits
        FROM app.purchase_order_lines l
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(CASE g.kind WHEN 'receipt' THEN r.packs ELSE -r.packs END), 0) AS received
            FROM app.goods_receipt_lines r
            JOIN app.goods_receipts g ON g.tenant_id = r.tenant_id AND g.id = r.goods_receipt_id
           WHERE r.purchase_order_line_id = l.id
        ) x
       WHERE l.id = ${line.lineId}::uuid AND l.purchase_order_id = ${o.purchaseOrderId}::uuid`;
    if (!found[0]) return "no_such_line";
    if (!found[0].fits) return "too_many";
    lines.push(found[0]);
  }

  const number = o.number(await nextCounter(tx, o.tenantId, GOODS_RECEIPT_COUNTER_KEY, o.period));
  const made = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO app.goods_receipts (tenant_id, number, kind, purchase_order_id, location_id, received_on,
                                    vendor_bill_number, vendor_bill_date, note, created_by)
    VALUES (${o.tenantId}::uuid, ${number}, ${o.kind}, ${o.purchaseOrderId}::uuid, ${o.locationId}::uuid,
            ${o.receivedOn}::date, ${o.vendorBillNumber ?? null}, ${o.vendorBillDate ?? null}::date,
            ${o.note ?? null}, ${o.userId}::uuid)
    RETURNING id`;
  const id = made[0]?.id;
  if (!id) throw new Error("recordGoods: nothing was written");

  for (const [i, line] of o.lines.entries()) {
    const item = lines[i]?.catalog_item_id ?? "";
    const moved = await recordStockMovement(tx, {
      tenantId: o.tenantId,
      userId: o.userId,
      locationId: o.locationId,
      catalogItemId: item,
      kind: o.kind === "receipt" ? "receipt" : "vendor_return",
      quantity: o.kind === "receipt" ? line.quantity : `-${line.quantity}`,
      movedOn: o.receivedOn,
      projectId: null,
      refType: "goods_receipt",
      refId: id,
      // Only what comes in at a price moves what stock costs.
      ...(o.kind === "receipt" ? { unitCostMinor: line.unitCostMinor, currency: o.currency } : {}),
      note: number,
    });
    if (typeof moved === "string") return moved;
    await tx.$executeRaw`
      INSERT INTO app.goods_receipt_lines (tenant_id, goods_receipt_id, purchase_order_line_id, catalog_item_id,
                                           packs, quantity, stock_movement_id, created_by)
      VALUES (${o.tenantId}::uuid, ${id}::uuid, ${line.lineId}::uuid, ${item}::uuid, ${line.packs}::numeric,
              ${line.quantity}::numeric, ${moved.id}::uuid, ${o.userId}::uuid)`;
  }

  // The order's state follows from what has arrived; one that was closed stays closed.
  const state = await tx.$queryRaw<{ every: boolean; any: boolean }[]>`
    SELECT bool_and(x.received >= l.packs) AS every, bool_or(x.received > 0) AS any
      FROM app.purchase_order_lines l
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(CASE g.kind WHEN 'receipt' THEN r.packs ELSE -r.packs END), 0) AS received
          FROM app.goods_receipt_lines r
          JOIN app.goods_receipts g ON g.tenant_id = r.tenant_id AND g.id = r.goods_receipt_id
         WHERE r.purchase_order_line_id = l.id
      ) x
     WHERE l.purchase_order_id = ${o.purchaseOrderId}::uuid`;
  const status: PurchaseOrderStatus =
    order.status === "closed"
      ? "closed"
      : state[0]?.every
        ? "received"
        : state[0]?.any
          ? "part_received"
          : "ordered";
  await tx.$executeRaw`
    UPDATE app.purchase_orders SET status = ${status} WHERE id = ${o.purchaseOrderId}::uuid AND status <> 'closed'`;
  return { id, number, status };
}

/** Closes an order whose rest will not come, with the reason. False when it is not open. */
export async function closePurchaseOrder(
  tx: TenantTx,
  o: { id: string; userId: string | null; reason: string },
): Promise<boolean> {
  assertUuid(o.id, "purchase order id");
  if (o.userId) assertUuid(o.userId, "user id");
  const closed = await tx.$executeRaw`
    UPDATE app.purchase_orders
       SET status = 'closed', closed_at = now(), closed_by = ${o.userId}::uuid, close_reason = ${o.reason}
     WHERE id = ${o.id}::uuid AND status IN ('ordered', 'part_received')`;
  return closed > 0;
}

/**
 * What is on its way for a project: per catalogue item, what the project's open orders still have to deliver, in
 * the item's own unit (the packs still to come times what a pack holds, added up exactly by the database).
 */
export async function onOrderForProject(
  tx: TenantTx,
  projectId: string,
): Promise<{ catalogItemId: string; quantity: string }[]> {
  assertUuid(projectId, "project id");
  const rows = await tx.$queryRaw<{ catalog_item_id: string; quantity: string }[]>`
    SELECT l.catalog_item_id, sum(round((l.packs - x.received) * l.pack_size, 3))::text AS quantity
      FROM app.purchase_order_lines l
      JOIN app.purchase_orders o ON o.tenant_id = l.tenant_id AND o.id = l.purchase_order_id
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(CASE g.kind WHEN 'receipt' THEN r.packs ELSE -r.packs END), 0) AS received
          FROM app.goods_receipt_lines r
          JOIN app.goods_receipts g ON g.tenant_id = r.tenant_id AND g.id = r.goods_receipt_id
         WHERE r.purchase_order_line_id = l.id
      ) x
     WHERE o.project_id = ${projectId}::uuid AND o.status IN ('ordered', 'part_received')
       AND l.packs > x.received
     GROUP BY l.catalog_item_id`;
  return rows.map((r) => ({ catalogItemId: r.catalog_item_id, quantity: plain(r.quantity) }));
}
