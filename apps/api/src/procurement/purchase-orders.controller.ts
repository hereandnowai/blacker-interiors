import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
  type StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  CalcError,
  money,
  moneyFromDecimal,
  moneyToFixed,
  packsToUnits,
  purchaseOrderValue,
  shortfall,
  unitPriceOfPack,
  type PurchaseTax,
} from "@designos/calc";
import {
  cancelPurchaseOrderSchema,
  closePurchaseOrderSchema,
  contractValueSchema,
  defaultApprovalLimit,
  financialYearOf,
  formatDocumentNumber,
  goodsReceiptSchema,
  goodsReturnSchema,
  PURCHASE_ORDER_STATUSES,
  PURCHASE_TAX_TREATMENTS,
  purchaseOrderSchema,
  PURCHASING_SETTINGS_KEY,
  purchasingSettingsFrom,
  purchasingSettingsSchema,
  QUANTITY_UNITS,
  returnPurchaseOrderSchema,
  type GoodsReceiptInput,
  type GoodsReturnInput,
  type PurchaseOrderInput,
  type PurchaseTaxTreatment,
  type PurchasingSettings,
} from "@designos/config";
import {
  cancelPurchaseOrder,
  closePurchaseOrder,
  createPurchaseOrder,
  deletePurchaseOrder,
  ensureSite,
  findCatalogItems,
  findGoodsReceipts,
  findProjects,
  findPurchaseOrders,
  findStockLocations,
  findVendors,
  placePurchaseOrder,
  receivedPacks,
  recordGoods,
  requestPurchaseApproval,
  returnPurchaseOrder,
  updatePurchaseOrder,
  type GoodsLineWrite,
  type GoodsRefusal,
  type PurchaseOrderRow,
  type PurchaseOrderWrite,
  type TenantTx,
} from "@designos/db";
import { LOCALES } from "@designos/i18n/locales";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import type { PurchaseOrderDocumentInput } from "@designos/pdf-templates";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { storedAmounts } from "../billing/amounts.js";
import { financialYearStart, readBillingSettings } from "../billing/billing-settings.controller.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import {
  PrintedDocuments,
  printedFileName,
  printedView,
  printRequest,
  type PrintedView,
} from "../common/printed-documents.js";
import { ZodValidationPipe } from "../common/zod.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { taxContextFromProfile } from "../quotes/quote-model.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const STEPS = [
  "edit",
  "delete",
  "request",
  "order",
  "approve",
  "return",
  "cancel",
  "receive",
  "return_goods",
  "close",
] as const;
const lineView = z.object({
  id: z.uuid(),
  catalogItemId: z.uuid(),
  description: z.string(),
  /** The item's own unit, and how many of it one pack holds. */
  unit: z.enum(QUANTITY_UNITS),
  packSize: z.string(),
  packLabel: z.string().nullable(),
  packs: z.string(),
  /** Of one pack, before tax. */
  priceMinor: z.number().int(),
  taxRate: z.string().nullable(),
  /** Packs times the price of a pack. */
  amountMinor: z.number().int(),
  vendorCode: z.string().nullable(),
  /** The packs that have arrived, with what went back taken off, and what is still to come. */
  receivedPacks: z.string(),
  toComePacks: z.string(),
});
const receiptView = z.object({
  id: z.uuid(),
  number: z.string(),
  /** `receipt`: goods that arrived. `return`: goods sent back to the vendor. */
  kind: z.enum(["receipt", "return"]),
  place: z.object({ id: z.uuid(), name: z.string() }),
  receivedOn: z.iso.date(),
  vendorBillNumber: z.string().nullable(),
  vendorBillDate: z.iso.date().nullable(),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdBy: z.string().nullable(),
  lines: z.array(
    z.object({
      lineId: z.uuid(),
      description: z.string(),
      unit: z.enum(QUANTITY_UNITS),
      packs: z.string(),
      /** In the item's own unit. */
      quantity: z.string(),
    }),
  ),
});
const receiptList = z.object({ items: z.array(receiptView) });
const received = z.object({
  id: z.uuid(),
  number: z.string(),
  /** The order's state after it. */
  status: z.enum(PURCHASE_ORDER_STATUSES),
});
const summary = z.object({
  id: z.uuid(),
  /** Given when the order is placed; null before. */
  number: z.string().nullable(),
  status: z.enum(PURCHASE_ORDER_STATUSES),
  vendor: z.object({ id: z.uuid(), name: z.string() }),
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  deliverTo: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  currency: z.string().length(3),
  totalMinor: z.number().int(),
  expectedOn: z.iso.date().nullable(),
  orderDate: z.iso.date().nullable(),
  createdAt: z.iso.datetime(),
});
const orderList = z.object({ items: z.array(summary) });
const orderView = summary.extend({
  /** The workspace's time zone, for showing when things happened. */
  timezone: z.string(),
  taxTreatment: z.enum(PURCHASE_TAX_TREATMENTS),
  notes: z.string().nullable(),
  lines: z.array(lineView),
  /** Taxable amount per rate, each tax, and the total. */
  amounts: contractValueSchema,
  /** The amount up to which an order goes out without approval, and whether this one is above it. */
  approvalLimitMinor: z.number().int(),
  needsApproval: z.boolean(),
  history: z.object({
    createdBy: z.string().nullable(),
    requestedAt: z.iso.datetime().nullable(),
    requestedBy: z.string().nullable(),
    returnedNote: z.string().nullable(),
    approvedAt: z.iso.datetime().nullable(),
    approvedBy: z.string().nullable(),
    orderedAt: z.iso.datetime().nullable(),
    orderedBy: z.string().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelledBy: z.string().nullable(),
    cancelReason: z.string().nullable(),
    closedAt: z.iso.datetime().nullable(),
    closedBy: z.string().nullable(),
    closeReason: z.string().nullable(),
  }),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(STEPS)),
});
type OrderView = z.infer<typeof orderView>;
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PURCHASE_ORDER_STATUSES).optional(),
  vendorId: z.uuid().optional(),
  projectId: z.uuid().optional(),
});
const settingsView = z.object({
  settings: purchasingSettingsSchema,
  currency: z.string().length(3),
  /** The limit as it applies: the one that is set, or the country's. In major units. */
  approvalLimit: z.string(),
});
const removed = z.object({ id: z.uuid() });

/** The workspace's settings for buying, with the defaults where nothing is kept. */
export async function readPurchasingSettings(tx: TenantTx): Promise<PurchasingSettings> {
  const row = await tx.tenant_settings.findFirst({
    where: { key: PURCHASING_SETTINGS_KEY },
    select: { value: true },
  });
  return purchasingSettingsFrom(row?.value);
}

/** What the workspace is and how it is taxed, as buying needs it. */
export async function buyingWorkspace(tx: TenantTx, tenantId: string) {
  const row = await tx.tenants.findUnique({
    where: { id: tenantId },
    select: { name: true, region: true, timezone: true, base_currency: true, tax_profile: true },
  });
  if (!row) throw new Error("The workspace is not readable");
  return {
    name: row.name,
    region: row.region.trim().toUpperCase(),
    timezone: row.timezone,
    currency: row.base_currency.trim(),
    taxProfile: (row.tax_profile ?? {}) as Record<string, unknown>,
  };
}

/** The tax a purchase carries: the workspace's regime and rate, and how the order says the vendor stands. */
function purchaseTax(profile: Record<string, unknown>, treatment: PurchaseTaxTreatment): PurchaseTax {
  const context = taxContextFromProfile(profile, null);
  return {
    regime: context.regime,
    defaultRate: context.defaultRate,
    sameState: treatment !== "other_state",
    charged: treatment !== "none",
  };
}

/** What is typed, checked against what is there, with every amount worked out by the engine. */
export async function purchaseOrderWrite(
  tx: TenantTx,
  v: { tenantId: string; userId: string | null },
  body: PurchaseOrderInput,
): Promise<PurchaseOrderWrite> {
  const tenant = await buyingWorkspace(tx, v.tenantId);
  const [vendor] = await findVendors(tx, { id: body.vendorId });
  if (!vendor) throw new BadRequestException({ code: "no_such_vendor", message: "There is no such vendor" });
  if (!vendor.active)
    throw new ConflictException({ code: "vendor_off", message: "This vendor is switched off" });
  if (body.projectId) {
    const [project] = await findProjects(tx, { id: body.projectId });
    if (!project)
      throw new BadRequestException({ code: "no_such_project", message: "There is no such project" });
  }
  let deliverTo: string | null = null;
  if (body.deliverToLocationId) {
    const [place] = await findStockLocations(tx, { id: body.deliverToLocationId });
    if (!place) throw new BadRequestException({ code: "no_such_place", message: "There is no such place" });
    deliverTo = place.id;
  } else if (body.deliverToSiteOfProjectId) {
    deliverTo = await ensureSite(tx, {
      tenantId: v.tenantId,
      userId: v.userId,
      projectId: body.deliverToSiteOfProjectId,
    });
    if (!deliverTo)
      throw new BadRequestException({ code: "no_such_project", message: "There is no such project" });
  }
  const items = new Map<string, { name: string; unit: string }>();
  for (const id of new Set(body.lines.map((line) => line.catalogItemId))) {
    const [item] = await findCatalogItems(tx, { id });
    if (!item)
      throw new BadRequestException({ code: "no_such_item", message: "The catalogue has no such item" });
    items.set(id, { name: item.name, unit: item.unit });
  }
  let worth;
  try {
    worth = purchaseOrderValue({
      currency: tenant.currency,
      tax: purchaseTax(tenant.taxProfile, body.taxTreatment),
      lines: body.lines.map((line, index) => ({
        id: String(index),
        packs: line.packs,
        // The price as the engine reads it: major units, written from the minor units that were sent.
        price: moneyToFixed(money(BigInt(line.priceMinor), tenant.currency)),
        taxRate: line.taxRate ?? null,
      })),
    });
  } catch (err) {
    if (!(err instanceof CalcError)) throw err;
    throw new BadRequestException({
      code: "purchase_order_invalid",
      message: err.message,
      details: { problem: err.code, line: Number(err.lineId) },
    });
  }
  return {
    vendorId: vendor.id,
    projectId: body.projectId ?? null,
    deliverTo,
    currency: tenant.currency,
    taxTreatment: body.taxTreatment,
    amounts: storedAmounts(worth.amounts),
    expectedOn: body.expectedOn ?? null,
    notes: body.notes ?? null,
    lines: body.lines.map((line, index) => ({
      catalogItemId: line.catalogItemId,
      description: items.get(line.catalogItemId)?.name ?? "",
      unit: items.get(line.catalogItemId)?.unit ?? "no",
      packSize: line.packSize,
      packLabel: line.packLabel ?? null,
      packs: line.packs,
      priceMinor: line.priceMinor,
      taxRate: line.taxRate ?? null,
      amountMinor: Number(worth.lines[index]?.amount.minor ?? 0n),
      vendorCode: line.vendorCode ?? null,
    })),
  };
}

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });
const wrongState = (): ConflictException =>
  new ConflictException({
    code: "purchase_order_wrong_state",
    message: "The order has moved on: it cannot take this step any more",
  });

/**
 * Purchase orders (PRD M11, Phase 5 S4). `purchases.write` prepares an order and, when it is within the
 * workspace's limit, places it; above the limit it is sent for approval, and `purchases.approve` approves it
 * (which places it) or sends it back. An order that has been placed has its number and does not change. Every
 * amount is `packages/calc`'s: a line is its packs times the price of a pack, and the tax is worked out as on a
 * quote. This controller never adds, multiplies or rounds money itself. Every mutation is audited.
 */
@ApiTags("procurement")
@Controller()
export class PurchaseOrdersController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
  ) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      canWrite: has("purchases.write"),
      canApprove: has("purchases.approve"),
      canStock: has("stock.manage"),
    };
  }

  private tenant(tx: TenantTx) {
    return buyingWorkspace(tx, this.viewer().tenantId);
  }

  /** The limit as it applies, in minor units of the workspace's currency. */
  private limit(
    settings: PurchasingSettings,
    region: string,
    currency: string,
  ): { text: string; minor: number } {
    const text = settings.approvalLimit ?? defaultApprovalLimit(region);
    return { text, minor: Number(moneyFromDecimal(text, currency).minor) };
  }

  private async order(tx: TenantTx, id: string): Promise<PurchaseOrderRow> {
    const [order] = await findPurchaseOrders(tx, { id });
    if (!order) throw notFound("Purchase order");
    return order;
  }

  private steps(
    order: PurchaseOrderRow,
    needsApproval: boolean,
    anyReceived: boolean,
  ): (typeof STEPS)[number][] {
    const v = this.viewer();
    const steps = new Set<(typeof STEPS)[number]>();
    if (order.status === "draft") {
      if (v.canWrite) {
        steps.add("edit");
        steps.add("delete");
        if (needsApproval && !v.canApprove) steps.add("request");
      }
      // Within the limit whoever buys places it; above it only someone who approves does.
      if ((v.canWrite && !needsApproval) || v.canApprove) steps.add("order");
      if (v.canWrite || v.canApprove) steps.add("cancel");
    }
    if (order.status === "awaiting_approval") {
      if (v.canApprove) {
        steps.add("approve");
        steps.add("return");
      }
      if (v.canWrite || v.canApprove) steps.add("cancel");
    }
    // One that went out is cancelled by someone who approves, and only while nothing has been received.
    if (order.status === "ordered" && v.canApprove) steps.add("cancel");
    // Goods come in while it is open; what has arrived can go back; the rest can be given up.
    const open = order.status === "ordered" || order.status === "part_received";
    if (open && v.canStock) steps.add("receive");
    if (anyReceived && v.canStock && ["part_received", "received", "closed"].includes(order.status))
      steps.add("return_goods");
    if (open && (v.canWrite || v.canApprove)) steps.add("close");
    return STEPS.filter((step) => steps.has(step));
  }

  private toSummary(order: PurchaseOrderRow): z.infer<typeof summary> {
    return {
      id: order.id,
      number: order.number,
      status: order.status,
      vendor: { id: order.vendorId, name: order.vendorName },
      project: order.projectId && order.projectName ? { id: order.projectId, name: order.projectName } : null,
      deliverTo:
        order.deliverTo && order.deliverToName ? { id: order.deliverTo, name: order.deliverToName } : null,
      currency: order.currency,
      totalMinor: order.totalMinor,
      expectedOn: order.expectedOn,
      orderDate: order.orderDate,
      createdAt: order.createdAt.toISOString(),
    };
  }

  private async view(tx: TenantTx, order: PurchaseOrderRow): Promise<OrderView> {
    const tenant = await this.tenant(tx);
    const limit = this.limit(await readPurchasingSettings(tx), tenant.region, order.currency);
    const needsApproval = order.totalMinor > limit.minor;
    const arrived = await receivedPacks(tx, order.id);
    const people = [
      order.createdBy,
      order.requestedBy,
      order.approvedBy,
      order.orderedBy,
      order.cancelledBy,
      order.closedBy,
    ].filter((id): id is string => id !== null);
    const names = new Map(
      people.length === 0
        ? []
        : (
            await tx.memberships.findMany({
              where: { user_id: { in: people } },
              select: { user_id: true, users: { select: { display_name: true, email: true } } },
            })
          ).map((m) => [m.user_id, m.users.display_name ?? m.users.email]),
    );
    const name = (id: string | null): string | null => (id === null ? null : (names.get(id) ?? null));
    return {
      ...this.toSummary(order),
      timezone: tenant.timezone,
      taxTreatment: order.taxTreatment,
      notes: order.notes,
      lines: order.lines.map((line) => {
        const got = arrived.get(line.id) ?? "0";
        // What is still to come is the engine's subtraction, never less than nothing.
        return { ...line, receivedPacks: got, toComePacks: shortfall(line.packs, [got]) };
      }),
      amounts: order.amounts,
      approvalLimitMinor: limit.minor,
      needsApproval,
      history: {
        createdBy: name(order.createdBy),
        requestedAt: order.requestedAt?.toISOString() ?? null,
        requestedBy: name(order.requestedBy),
        returnedNote: order.returnedNote,
        approvedAt: order.approvedAt?.toISOString() ?? null,
        approvedBy: name(order.approvedBy),
        orderedAt: order.orderedAt?.toISOString() ?? null,
        orderedBy: name(order.orderedBy),
        cancelledAt: order.cancelledAt?.toISOString() ?? null,
        cancelledBy: name(order.cancelledBy),
        cancelReason: order.cancelReason,
        closedAt: order.closedAt?.toISOString() ?? null,
        closedBy: name(order.closedBy),
        closeReason: order.closeReason,
      },
      actions: this.steps(
        order,
        needsApproval,
        [...arrived.values()].some((packs) => packs !== "0"),
      ),
    };
  }

  private written(tx: TenantTx, body: PurchaseOrderInput): Promise<PurchaseOrderWrite> {
    return purchaseOrderWrite(tx, this.viewer(), body);
  }

  @RequirePermissions("purchases.read")
  @Get("purchasing-settings")
  @ApiZodResponse(200, settingsView)
  async settings(): Promise<z.infer<typeof settingsView>> {
    return this.tdb.run(async (tx) => {
      const tenant = await this.tenant(tx);
      const settings = await readPurchasingSettings(tx);
      return {
        settings,
        currency: tenant.currency,
        approvalLimit: this.limit(settings, tenant.region, tenant.currency).text,
      };
    });
  }

  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "purchasing_settings", captureResult: true })
  @Put("purchasing-settings")
  @ApiZodBody(purchasingSettingsSchema)
  @ApiZodResponse(200, settingsView)
  async putSettings(
    @ZodBody(purchasingSettingsSchema) body: PurchasingSettings,
  ): Promise<z.infer<typeof settingsView>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await tx.tenant_settings.upsert({
        where: { tenant_id_key: { tenant_id: v.tenantId, key: PURCHASING_SETTINGS_KEY } },
        update: { value: body as never },
        create: {
          tenant_id: v.tenantId,
          key: PURCHASING_SETTINGS_KEY,
          value: body as never,
          created_by: v.userId,
        },
      });
      const tenant = await this.tenant(tx);
      return {
        settings: body,
        currency: tenant.currency,
        approvalLimit: this.limit(body, tenant.region, tenant.currency).text,
      };
    });
  }

  @RequirePermissions("purchases.read")
  @Get("purchase-orders")
  @ApiZodResponse(200, orderList)
  async list(
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ): Promise<z.infer<typeof orderList>> {
    const rows = await this.tdb.run((tx) =>
      findPurchaseOrders(tx, {
        ...(q.q ? { q: q.q } : {}),
        ...(q.status ? { statuses: [q.status] } : {}),
        ...(q.vendorId ? { vendorId: q.vendorId } : {}),
        ...(q.projectId ? { projectId: q.projectId } : {}),
      }),
    );
    return { items: rows.map((row) => this.toSummary(row)) };
  }

  /** Writes an order in draft. Nothing is ordered until it is placed. */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "purchase_order" })
  @Post("purchase-orders")
  @ApiZodBody(purchaseOrderSchema)
  @ApiZodResponse(201, orderView, "Created")
  async create(@ZodBody(purchaseOrderSchema) body: PurchaseOrderInput): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const made = await createPurchaseOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        order: await this.written(tx, body),
      });
      return this.view(tx, await this.order(tx, made.id));
    });
  }

  @RequirePermissions("purchases.read")
  @Get("purchase-orders/:id")
  @ApiZodResponse(200, orderView)
  async get(@Param("id", idParam) id: string): Promise<OrderView> {
    return this.tdb.run(async (tx) => this.view(tx, await this.order(tx, id)));
  }

  /** Rewrites an order that is still a draft, as a whole. */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "purchase_order" })
  @Put("purchase-orders/:id")
  @ApiZodBody(purchaseOrderSchema)
  @ApiZodResponse(200, orderView)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(purchaseOrderSchema) body: PurchaseOrderInput,
  ): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const before = await this.order(tx, id);
      if (before.status !== "draft") throw wrongState();
      const changed = await updatePurchaseOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        order: await this.written(tx, body),
      });
      if (!changed) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "purchase_order" })
  @Delete("purchase-orders/:id")
  @HttpCode(200)
  @ApiZodResponse(200, removed)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.order(tx, id);
      if (!(await deletePurchaseOrder(tx, id))) throw wrongState();
      return { id };
    });
  }

  /** Sends a draft above the limit to someone who approves. */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "purchase_order" })
  @Post("purchase-orders/:id/request")
  @HttpCode(200)
  @ApiZodResponse(200, orderView)
  async request(@Param("id", idParam) id: string): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.order(tx, id);
      if (!(await requestPurchaseApproval(tx, { id, userId: v.userId }))) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  /** Sends an order that waits for approval back to whoever wrote it, with the reason. */
  @RequirePermissions("purchases.approve")
  @AuditEntity({ type: "purchase_order" })
  @Post("purchase-orders/:id/return")
  @HttpCode(200)
  @ApiZodBody(returnPurchaseOrderSchema)
  @ApiZodResponse(200, orderView)
  async sendBack(
    @Param("id", idParam) id: string,
    @ZodBody(returnPurchaseOrderSchema) body: z.infer<typeof returnPurchaseOrderSchema>,
  ): Promise<OrderView> {
    return this.tdb.run(async (tx) => {
      await this.order(tx, id);
      if (!(await returnPurchaseOrder(tx, { id, note: body.note }))) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  /**
   * Places the order: it gets the next number of its financial year and today's date, and from here on does not
   * change. Whoever buys places an order within the workspace's limit; above it, and for an order that waits for
   * approval, only someone who approves does, which is the approval.
   */
  @RequirePermissions("purchases.read")
  @AuditEntity({ type: "purchase_order" })
  @Post("purchase-orders/:id/order")
  @HttpCode(200)
  @ApiZodResponse(200, orderView)
  async place(@Param("id", idParam) id: string): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const order = await this.order(tx, id);
      const before = await this.view(tx, order);
      if (order.status !== "draft" && order.status !== "awaiting_approval") throw wrongState();
      if (!before.actions.includes("order") && !before.actions.includes("approve")) {
        throw new ConflictException({
          code: "needs_approval",
          message: "This order is above the limit: it is placed by someone who approves purchases",
        });
      }
      const tenant = await this.tenant(tx);
      const [vendor] = await findVendors(tx, { id: order.vendorId });
      const billing = await readBillingSettings(tx);
      const { letterhead } = await readLetterhead(tx);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
      const period = financialYearOf(today, financialYearStart(billing, tenant.region));
      const prefix = (await readPurchasingSettings(tx)).prefixes.purchase_order;
      const placed = await placePurchaseOrder(tx, {
        tenantId: v.tenantId,
        id,
        userId: v.userId,
        from: v.canApprove ? ["draft", "awaiting_approval"] : ["draft"],
        approved: v.canApprove && before.needsApproval,
        period,
        number: (sequence) => formatDocumentNumber(prefix, period, sequence),
        orderDate: today,
        details: {
          buyer: { name: tenant.name, address: letterhead.address ?? null, taxNumber: billing.taxNumber },
          vendor: {
            name: order.vendorName,
            address:
              [vendor?.address, vendor?.city, vendor?.region]
                .filter((part): part is string => !!part)
                .join(", ") || null,
            taxNumber: vendor?.taxNumber ?? null,
          },
          deliverTo: order.deliverToName,
        },
      });
      if (!placed) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  /**
   * Cancels an order, with the reason. A draft or one that waits for approval by whoever buys; one that went out
   * only by someone who approves, and only while nothing has been received against it.
   */
  @RequirePermissions("purchases.read")
  @AuditEntity({ type: "purchase_order" })
  @Post("purchase-orders/:id/cancel")
  @HttpCode(200)
  @ApiZodBody(cancelPurchaseOrderSchema)
  @ApiZodResponse(200, orderView)
  async cancel(
    @Param("id", idParam) id: string,
    @ZodBody(cancelPurchaseOrderSchema) body: z.infer<typeof cancelPurchaseOrderSchema>,
  ): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const before = await this.view(tx, await this.order(tx, id));
      if (!before.actions.includes("cancel")) {
        if (before.status === "ordered" || before.status === "draft" || before.status === "awaiting_approval")
          throw new ConflictException({
            code: "not_allowed",
            message: "This order is cancelled by someone who approves purchases",
          });
        throw wrongState();
      }
      const cancelled = await cancelPurchaseOrder(tx, {
        id,
        from: [before.status],
        userId: v.userId,
        reason: body.reason,
      });
      if (!cancelled) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  private refuseGoods(why: GoodsRefusal, kind: "receipt" | "return"): never {
    if (why === "no_such_line")
      throw new BadRequestException({ code: "no_such_line", message: "The order has no such line" });
    if (why === "no_location" || why === "no_item" || why === "no_project")
      throw new BadRequestException({ code: "no_such_place", message: "There is no such place" });
    const messages = {
      order_wrong_state:
        kind === "receipt"
          ? "Goods are received against an order that is open"
          : "Goods go back against an order that something has arrived of",
      too_many:
        kind === "receipt"
          ? "That is more than is still to come on a line"
          : "That is more than has arrived of a line",
      location_off: "This place is switched off",
      not_enough: "The place does not hold that much of the item any more",
    };
    throw new ConflictException({
      code: why === "order_wrong_state" ? "purchase_order_wrong_state" : why,
      message: messages[why],
    });
  }

  /** Writes a receipt or a return: the packs of each line in the item's own unit, by the engine. */
  private async goods(
    tx: TenantTx,
    o: {
      kind: "receipt" | "return";
      order: PurchaseOrderRow;
      locationId: string;
      day: string | undefined;
      lines: readonly { lineId: string; packs: string }[];
      vendorBillNumber?: string | null;
      vendorBillDate?: string | null;
      note?: string | null;
    },
  ): Promise<z.infer<typeof received>> {
    const v = this.viewer();
    const tenant = await this.tenant(tx);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
    if (o.day && o.day > today) {
      throw new ConflictException({
        code: "received_in_future",
        message: "Goods cannot be received on a day to come",
      });
    }
    const receivedOn = o.day ?? today;
    const written: GoodsLineWrite[] = o.lines.map((line) => {
      const ordered = o.order.lines.find((l) => l.id === line.lineId);
      if (!ordered) this.refuseGoods("no_such_line", o.kind);
      return {
        lineId: line.lineId,
        packs: line.packs,
        quantity: packsToUnits(line.packs, ordered.packSize),
        unitCostMinor: Number(
          unitPriceOfPack(money(BigInt(ordered.priceMinor), o.order.currency), ordered.packSize).minor,
        ),
      };
    });
    const billing = await readBillingSettings(tx);
    const period = financialYearOf(receivedOn, financialYearStart(billing, tenant.region));
    const prefix = (await readPurchasingSettings(tx)).prefixes.goods_receipt;
    const done = await recordGoods(tx, {
      tenantId: v.tenantId,
      userId: v.userId,
      kind: o.kind,
      purchaseOrderId: o.order.id,
      locationId: o.locationId,
      receivedOn,
      period,
      number: (sequence) => formatDocumentNumber(prefix, period, sequence),
      currency: o.order.currency,
      vendorBillNumber: o.vendorBillNumber ?? null,
      vendorBillDate: o.vendorBillDate ?? null,
      note: o.note ?? null,
      lines: written,
    });
    // A refusal ends the request's transaction, which takes back whatever was written before it.
    if (typeof done === "string") this.refuseGoods(done, o.kind);
    return done;
  }

  private async receiptViews(tx: TenantTx, orderId: string): Promise<z.infer<typeof receiptView>[]> {
    const rows = await findGoodsReceipts(tx, orderId);
    const people = rows.map((r) => r.createdBy).filter((id): id is string => id !== null);
    const names = new Map(
      people.length === 0
        ? []
        : (
            await tx.memberships.findMany({
              where: { user_id: { in: people } },
              select: { user_id: true, users: { select: { display_name: true, email: true } } },
            })
          ).map((m) => [m.user_id, m.users.display_name ?? m.users.email]),
    );
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      kind: r.kind,
      place: { id: r.locationId, name: r.locationName },
      receivedOn: r.receivedOn,
      vendorBillNumber: r.vendorBillNumber,
      vendorBillDate: r.vendorBillDate,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      createdBy: r.createdBy === null ? null : (names.get(r.createdBy) ?? null),
      lines: r.lines.map((l) => ({
        lineId: l.purchaseOrderLineId,
        description: l.description,
        unit: l.unit,
        packs: l.packs,
        quantity: l.quantity,
      })),
    }));
  }

  /** What has arrived against the order and what went back, oldest first. */
  @RequirePermissions("purchases.read")
  @Get("purchase-orders/:id/receipts")
  @ApiZodResponse(200, receiptList)
  async receipts(@Param("id", idParam) id: string): Promise<z.infer<typeof receiptList>> {
    return this.tdb.run(async (tx) => {
      await this.order(tx, id);
      return { items: await this.receiptViews(tx, id) };
    });
  }

  /**
   * Records goods that arrived against an order that is open: so many packs of each line, at most what is still
   * to come. They go into stock at the place the order names unless another is given, at the order's price, and
   * the order becomes partly received or received. Several deliveries are several receipts.
   */
  @RequirePermissions("stock.manage")
  @AuditEntity({ type: "goods_receipt", captureResult: true })
  @Post("purchase-orders/:id/receipts")
  @ApiZodBody(goodsReceiptSchema)
  @ApiZodResponse(201, received, "Created")
  async receive(
    @Param("id", idParam) id: string,
    @ZodBody(goodsReceiptSchema) body: GoodsReceiptInput,
  ): Promise<z.infer<typeof received>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const order = await this.order(tx, id);
      let locationId = body.locationId ?? order.deliverTo;
      if (body.siteOfProjectId) {
        locationId = await ensureSite(tx, {
          tenantId: v.tenantId,
          userId: v.userId,
          projectId: body.siteOfProjectId,
        });
      }
      if (!locationId) {
        throw new BadRequestException({
          code: "no_place",
          message: "Say where the goods went: the order names no place",
        });
      }
      return this.goods(tx, {
        kind: "receipt",
        order,
        locationId,
        day: body.receivedOn,
        lines: body.lines,
        vendorBillNumber: body.vendorBillNumber ?? null,
        vendorBillDate: body.vendorBillDate ?? null,
        note: body.note ?? null,
      });
    });
  }

  /**
   * Records goods sent back to the vendor: so many packs of a line, at most what has arrived of it, out of the
   * place they are in. What went back is to come again, unless the order is closed.
   */
  @RequirePermissions("stock.manage")
  @AuditEntity({ type: "goods_receipt", captureResult: true })
  @Post("purchase-orders/:id/returns")
  @ApiZodBody(goodsReturnSchema)
  @ApiZodResponse(201, received, "Created")
  async sendGoodsBack(
    @Param("id", idParam) id: string,
    @ZodBody(goodsReturnSchema) body: GoodsReturnInput,
  ): Promise<z.infer<typeof received>> {
    return this.tdb.run(async (tx) =>
      this.goods(tx, {
        kind: "return",
        order: await this.order(tx, id),
        locationId: body.locationId,
        day: body.returnedOn,
        lines: body.lines,
        note: body.reason,
      }),
    );
  }

  /** Closes an order whose rest will not come, with the reason. What arrived stays as it is. */
  @RequirePermissions("purchases.read")
  @AuditEntity({ type: "purchase_order" })
  @Post("purchase-orders/:id/close")
  @HttpCode(200)
  @ApiZodBody(closePurchaseOrderSchema)
  @ApiZodResponse(200, orderView)
  async close(
    @Param("id", idParam) id: string,
    @ZodBody(closePurchaseOrderSchema) body: z.infer<typeof closePurchaseOrderSchema>,
  ): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const before = await this.view(tx, await this.order(tx, id));
      if (!v.canWrite && !v.canApprove) {
        throw new ConflictException({
          code: "not_allowed",
          message: "An order is closed by whoever buys or approves purchases",
        });
      }
      if (!before.actions.includes("close")) throw wrongState();
      if (!(await closePurchaseOrder(tx, { id, userId: v.userId, reason: body.reason }))) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  /**
   * Asks for the order as a PDF, to send to the vendor. A draft prints with "Draft" across it and no number; one
   * that was placed says what it said on the day. Nothing is worked out here: the figures are the ones kept.
   */
  @RequirePermissions("purchases.read")
  @AuditEntity({ type: "purchase_order_document" })
  @Post("purchase-orders/:id/pdf")
  @HttpCode(202)
  @ApiZodBody(printRequest)
  @ApiZodResponse(202, printedView, "Accepted")
  async requestPdf(
    @Param("id", idParam) id: string,
    @ZodBody(printRequest) body: z.infer<typeof printRequest>,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      const order = await this.order(tx, id);
      if (order.status === "cancelled") {
        throw new ConflictException({
          code: "purchase_order_cancelled",
          message: "A cancelled order is not printed",
        });
      }
      const tenant = await this.tenant(tx);
      const row = await tx.tenants.findUnique({
        where: { id: this.viewer().tenantId },
        select: { default_locale: true },
      });
      const locale = body.locale ?? LOCALES.find((l) => l === row?.default_locale) ?? "en";
      const { letterhead, logo } = await readLetterhead(tx);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
      // One that was placed says what it said then; a draft says how things stand today.
      const [vendor] = order.details ? [] : await findVendors(tx, { id: order.vendorId });
      const said = order.details ?? {
        buyer: {
          name: tenant.name,
          address: letterhead.address ?? null,
          taxNumber: (await readBillingSettings(tx)).taxNumber,
        },
        vendor: {
          name: order.vendorName,
          address:
            [vendor?.address, vendor?.city, vendor?.region]
              .filter((part): part is string => !!part)
              .join(", ") || null,
          taxNumber: vendor?.taxNumber ?? null,
        },
        deliverTo: order.deliverToName,
      };
      const document: PurchaseOrderDocumentInput = {
        locale,
        letterhead: { name: said.buyer.name, logo: null, ...letterhead },
        vendor: {
          name: said.vendor.name,
          lines: said.vendor.address ? [said.vendor.address] : [],
          taxNumber: said.vendor.taxNumber,
        },
        number: order.number,
        date: order.orderDate ?? today,
        expectedOn: order.expectedOn,
        deliverTo: said.deliverTo,
        projectName: order.projectName,
        buyerTaxNumber: said.buyer.taxNumber,
        currency: order.currency,
        lines: order.lines.map((line) => ({
          description: line.description,
          vendorCode: line.vendorCode,
          packLabel: line.packLabel,
          packSize: line.packSize,
          unit: line.unit,
          packs: line.packs,
          priceMinor: line.priceMinor,
          amountMinor: line.amountMinor,
        })),
        amounts: {
          taxableMinor: order.amounts.taxableMinor,
          components: order.amounts.groups.flatMap((group) => group.components),
          totalMinor: order.totalMinor,
        },
        amountInWords: amountInWords(
          BigInt(order.totalMinor),
          order.currency,
          wordsSystemFor(locale, tenant.region),
        ),
        notes: order.notes,
      };
      const printed = await this.printed.request(tx, {
        kind: "purchase_order",
        entityId: id,
        locale,
        input: {
          document,
          logo: logo ? { key: logo.key, sha256: logo.sha256, contentType: logo.contentType } : null,
        },
      });
      return this.printed.view(printed, printedFileName(order.number ?? "", locale, "purchase-order"));
    });
  }

  @RequirePermissions("purchases.read")
  @Get("purchase-orders/:id/pdf/:documentId")
  @ApiZodResponse(200, printedView)
  async pdfState(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      const order = await this.order(tx, id);
      const row = await this.printed.find(tx, "purchase_order", id, documentId);
      return this.printed.view(row, printedFileName(order.number ?? "", row.locale, "purchase-order"));
    });
  }

  @RequirePermissions("purchases.read")
  @Get("purchase-orders/:id/pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async pdfFile(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { order, row } = await this.tdb.run(async (tx) => ({
      order: await this.order(tx, id),
      row: await this.printed.find(tx, "purchase_order", id, documentId),
    }));
    return this.printed.send(res, row, printedFileName(order.number ?? "", row.locale, "purchase-order"));
  }
}
