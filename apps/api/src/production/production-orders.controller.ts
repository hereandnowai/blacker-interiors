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
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import { cutListTotals } from "@designos/calc";
import {
  cutListImportSchema,
  cutListPartSchema,
  cutListSchema,
  financialYearOf,
  formatDocumentNumber,
  nextProductionStage,
  previousProductionStage,
  PRODUCTION_STAGES,
  productionBackSchema,
  productionCancelSchema,
  productionOrderSchema,
  QUANTITY_UNITS,
  type ProductionOrderInput,
} from "@designos/config";
import {
  createProductionOrder,
  deleteProductionOrder,
  findContracts,
  findProductionOrders,
  findProjects,
  moveProductionOrder,
  notifyDispatchPaymentDue,
  productionMaterials,
  setCutList,
  updateProductionOrder,
  type ProductionOrderRow,
  type ProductionOrderWrite,
  type TenantTx,
} from "@designos/db";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { financialYearStart, readBillingSettings } from "../billing/billing-settings.controller.js";
import { milestonesOf } from "../billing/contract-plan.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { buyingWorkspace, readPurchasingSettings } from "../procurement/purchase-orders.controller.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { cutListCsv, parseCutListCsv } from "./cut-list-csv.js";

const idParam = new ZodValidationPipe(z.uuid());

const STEPS = ["edit", "delete", "advance", "back", "cancel", "cut_list", "issue"] as const;
const stage = z.enum(PRODUCTION_STAGES);
const summary = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string(),
  stage,
  project: z.object({ id: z.uuid(), name: z.string() }),
  client: z.string().nullable(),
  dueOn: z.iso.date().nullable(),
  createdAt: z.iso.datetime(),
  dispatchedAt: z.iso.datetime().nullable(),
});
const orderList = z.object({ items: z.array(summary) });
const partView = cutListPartSchema.extend({ id: z.uuid() });
const orderView = summary.extend({
  /** The workspace's time zone, for showing when things happened. */
  timezone: z.string(),
  notes: z.string().nullable(),
  items: z.array(
    z.object({ id: z.uuid(), description: z.string(), quantity: z.string(), unit: z.enum(QUANTITY_UNITS) }),
  ),
  /** The line of a contract's payment schedule that falls due when this order is dispatched. */
  payment: z
    .object({ contractId: z.uuid(), contractNumber: z.string(), line: z.number().int(), label: z.string() })
    .nullable(),
  /** The stage it goes to next, and the one it can be sent back to; null where there is none. */
  next: stage.nullable(),
  previous: stage.nullable(),
  cancelReason: z.string().nullable(),
  /** Every move, oldest first. */
  history: z.array(
    z.object({
      from: stage,
      to: stage,
      note: z.string().nullable(),
      at: z.iso.datetime(),
      by: z.string().nullable(),
    }),
  ),
  cutList: z.object({
    parts: z.array(partView),
    /** Per board (a material in a thickness): pieces, square metres and metres of edge band, net of the parts. */
    totals: z.object({
      boards: z.array(
        z.object({
          material: z.string(),
          thicknessMm: z.string(),
          pieces: z.number().int(),
          areaSqM: z.string(),
          bandM: z.string(),
        }),
      ),
      pieces: z.number().int(),
      areaSqM: z.string(),
      bandM: z.string(),
    }),
  }),
  /** Materials issued from stock for this order, less what came back; in each material's own unit. */
  materials: z.array(
    z.object({
      catalogItemId: z.uuid(),
      name: z.string(),
      unit: z.enum(QUANTITY_UNITS),
      quantity: z.string(),
    }),
  ),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(STEPS)),
});
type OrderView = z.infer<typeof orderView>;
const listQuery = z.object({
  stage: stage.optional(),
  /** `open`: what is planned or on the floor. */
  show: z.enum(["open", "all"]).default("all"),
  projectId: z.uuid().optional(),
});
const options = z.object({
  /** The project's signed contracts, each with the lines of its payment schedule. */
  contracts: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      title: z.string().nullable(),
      lines: z.array(z.object({ index: z.number().int(), label: z.string(), percent: z.string() })),
    }),
  ),
});
const removed = z.object({ id: z.uuid() });

const notFound = (): NotFoundException =>
  new NotFoundException({ code: "not_found", message: "Production order not found" });
const wrongState = (): ConflictException =>
  new ConflictException({
    code: "production_wrong_state",
    message: "The production order has moved on: it cannot take this step any more",
  });

/**
 * Production orders (PRD M12, Phase 5 S6). A job on the factory floor for a project: what is made, the stage it
 * is at, and its cut list. `production.manage` writes it and moves it through cutting, edge banding, assembly,
 * quality check and dispatch, one stage at a time; a stage can be sent back one step with the reason (P5-Q7).
 * When it is dispatched and names a line of a contract's payment schedule, the people who bill are told to raise
 * that invoice; the invoice is not raised by itself (P5-Q9). The cut list's totals are `packages/calc`'s. Someone
 * who only sees the projects they are on sees only those projects' orders. Every mutation is audited.
 */
@ApiTags("production")
@Controller()
export class ProductionOrdersController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      seesAllProjects: has("projects.read_all"),
      canManage: has("production.manage"),
      canStock: has("stock.manage"),
    };
  }

  /** The record-level rule for someone who only sees the projects they are on. */
  private scope(): { memberUserId?: string } {
    const v = this.viewer();
    return v.seesAllProjects || !v.userId ? {} : { memberUserId: v.userId };
  }

  private async order(tx: TenantTx, id: string): Promise<ProductionOrderRow> {
    const [order] = await findProductionOrders(tx, { id, ...this.scope() });
    if (!order) throw notFound();
    return order;
  }

  private toSummary(order: ProductionOrderRow): z.infer<typeof summary> {
    return {
      id: order.id,
      number: order.number,
      title: order.title,
      stage: order.stage,
      project: { id: order.projectId, name: order.projectName },
      client: order.clientName,
      dueOn: order.dueOn,
      createdAt: order.createdAt.toISOString(),
      dispatchedAt: order.dispatchedAt?.toISOString() ?? null,
    };
  }

  private async view(tx: TenantTx, order: ProductionOrderRow): Promise<OrderView> {
    const v = this.viewer();
    const tenant = await buyingWorkspace(tx, v.tenantId);
    const open = order.stage !== "dispatched" && order.stage !== "cancelled";
    const next = open ? nextProductionStage(order.stage) : null;
    const previous = open ? previousProductionStage(order.stage) : null;
    const steps = new Set<(typeof STEPS)[number]>();
    if (v.canManage && open) {
      steps.add("edit");
      steps.add("cut_list");
      steps.add("cancel");
      if (next) steps.add("advance");
      if (previous) steps.add("back");
      if (order.stage === "planned") steps.add("delete");
    }
    if (v.canStock && open) steps.add("issue");
    const parts = order.parts;
    return {
      ...this.toSummary(order),
      timezone: tenant.timezone,
      notes: order.notes,
      items: order.items.map((item) => ({
        ...item,
        unit: item.unit as (typeof QUANTITY_UNITS)[number],
      })),
      payment:
        order.contractId !== null && order.paymentLine !== null
          ? {
              contractId: order.contractId,
              contractNumber: order.contractNumber ?? "",
              line: order.paymentLine,
              label: order.paymentLabel ?? "",
            }
          : null,
      next,
      previous,
      cancelReason: order.cancelReason,
      history: order.events.map((event) => ({
        from: event.fromStage,
        to: event.toStage,
        note: event.note,
        at: event.at.toISOString(),
        by: event.byName,
      })),
      cutList: { parts, totals: cutListTotals(parts) },
      materials: (await productionMaterials(tx, order.id)).map((m) => ({
        ...m,
        unit: m.unit as (typeof QUANTITY_UNITS)[number],
      })),
      actions: STEPS.filter((step) => steps.has(step)),
    };
  }

  /** The project, if the caller can see it. */
  private async project(tx: TenantTx, projectId: string): Promise<void> {
    const [project] = await findProjects(tx, { id: projectId, ...this.scope() });
    if (!project)
      throw new BadRequestException({ code: "no_such_project", message: "There is no such project" });
  }

  /** The payment line an order names, checked against the contract: it is the project's, signed, and has it. */
  private async payment(
    tx: TenantTx,
    projectId: string,
    body: Pick<ProductionOrderInput, "contractId" | "paymentLine">,
  ): Promise<Pick<ProductionOrderWrite, "contractId" | "paymentLine" | "paymentLabel">> {
    if (body.contractId == null || body.paymentLine == null)
      return { contractId: null, paymentLine: null, paymentLabel: null };
    const [contract] = await findContracts(tx, { id: body.contractId });
    if (contract?.projectId !== projectId)
      throw new BadRequestException({
        code: "no_such_contract",
        message: "This project has no such contract",
      });
    if (contract.status !== "signed")
      throw new ConflictException({ code: "contract_not_signed", message: "The contract is not signed" });
    const line = milestonesOf(contract)[body.paymentLine];
    if (!line)
      throw new BadRequestException({
        code: "no_such_payment_line",
        message: "The contract's payment schedule has no such line",
      });
    return { contractId: contract.id, paymentLine: body.paymentLine, paymentLabel: line.label };
  }

  @RequirePermissions("production.read")
  @Get("production-orders")
  @ApiZodResponse(200, orderList)
  async list(
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ): Promise<z.infer<typeof orderList>> {
    const rows = await this.tdb.run((tx) =>
      findProductionOrders(tx, {
        ...this.scope(),
        ...(q.stage ? { stage: q.stage } : {}),
        ...(q.show === "open" ? { open: true } : {}),
        ...(q.projectId ? { projectId: q.projectId } : {}),
      }),
    );
    return { items: rows.map((row) => this.toSummary(row)) };
  }

  /** What a production order for this project can name: its signed contracts and their payment lines. */
  @RequirePermissions("production.manage")
  @Get("production-orders/options")
  @ApiZodResponse(200, options)
  async options(
    @Query(new ZodValidationPipe(z.object({ projectId: z.uuid() }))) q: { projectId: string },
  ): Promise<z.infer<typeof options>> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, q.projectId);
      const contracts = (await findContracts(tx, { projectId: q.projectId })).filter(
        (contract) => contract.status === "signed",
      );
      return {
        contracts: contracts.map((contract) => ({
          id: contract.id,
          number: contract.number,
          title: contract.title,
          lines: milestonesOf(contract).map((line, index) => ({ index, ...line })),
        })),
      };
    });
  }

  /** Writes a production order, planned. It gets its number at once. */
  @RequirePermissions("production.manage")
  @AuditEntity({ type: "production_order" })
  @Post("production-orders")
  @ApiZodBody(productionOrderSchema)
  @ApiZodResponse(201, orderView, "Created")
  async create(@ZodBody(productionOrderSchema) body: ProductionOrderInput): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, body.projectId);
      const payment = await this.payment(tx, body.projectId, body);
      const tenant = await buyingWorkspace(tx, v.tenantId);
      const billing = await readBillingSettings(tx);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
      const period = financialYearOf(today, financialYearStart(billing, tenant.region));
      const prefix = (await readPurchasingSettings(tx)).prefixes.production_order;
      const made = await createProductionOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        period,
        number: (sequence) => formatDocumentNumber(prefix, period, sequence),
        order: {
          projectId: body.projectId,
          title: body.title,
          dueOn: body.dueOn ?? null,
          notes: body.notes ?? null,
          ...payment,
          items: body.items,
        },
      });
      return this.view(tx, await this.order(tx, made.id));
    });
  }

  @RequirePermissions("production.read")
  @Get("production-orders/:id")
  @ApiZodResponse(200, orderView)
  async get(@Param("id", idParam) id: string): Promise<OrderView> {
    return this.tdb.run(async (tx) => this.view(tx, await this.order(tx, id)));
  }

  /** Rewrites a production order as a whole, while it has not gone out. Its project stays. */
  @RequirePermissions("production.manage")
  @AuditEntity({ type: "production_order" })
  @Put("production-orders/:id")
  @ApiZodBody(productionOrderSchema)
  @ApiZodResponse(200, orderView)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(productionOrderSchema) body: ProductionOrderInput,
  ): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const before = await this.order(tx, id);
      if (body.projectId !== before.projectId)
        throw new BadRequestException({
          code: "project_fixed",
          message: "A production order stays with its project",
        });
      const payment = await this.payment(tx, before.projectId, body);
      const changed = await updateProductionOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        order: {
          title: body.title,
          dueOn: body.dueOn ?? null,
          notes: body.notes ?? null,
          ...payment,
          items: body.items,
        },
      });
      if (!changed) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  /** Removes a production order that was never started and has had no materials. */
  @RequirePermissions("production.manage")
  @AuditEntity({ type: "production_order" })
  @Delete("production-orders/:id")
  @HttpCode(200)
  @ApiZodResponse(200, removed)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.order(tx, id);
      const gone = await deleteProductionOrder(tx, id);
      if (gone === "in_use")
        throw new ConflictException({
          code: "production_in_use",
          message: "Materials were issued for this order: cancel it instead",
        });
      if (!gone) throw wrongState();
      return { id };
    });
  }

  /**
   * Moves the order on one stage: from planned to cutting, and so on to dispatch; from dispatch it is dispatched,
   * which is the end. Those who bill are then told about the payment line it names.
   */
  @RequirePermissions("production.manage")
  @AuditEntity({ type: "production_order" })
  @Post("production-orders/:id/advance")
  @HttpCode(200)
  @ApiZodResponse(200, orderView)
  async advance(@Param("id", idParam) id: string): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const order = await this.order(tx, id);
      const to = order.stage === "cancelled" ? null : nextProductionStage(order.stage);
      if (!to) throw wrongState();
      const moved = await moveProductionOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        from: order.stage,
        to,
        note: null,
      });
      if (!moved) throw wrongState();
      if (to === "dispatched")
        await notifyDispatchPaymentDue(tx, { productionOrderId: id, byUserId: v.userId });
      return this.view(tx, await this.order(tx, id));
    });
  }

  /** Sends the order back one stage, with the reason (a failed quality check goes back to assembly). */
  @RequirePermissions("production.manage")
  @AuditEntity({ type: "production_order" })
  @Post("production-orders/:id/back")
  @HttpCode(200)
  @ApiZodBody(productionBackSchema)
  @ApiZodResponse(200, orderView)
  async back(
    @Param("id", idParam) id: string,
    @ZodBody(productionBackSchema) body: z.infer<typeof productionBackSchema>,
  ): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const order = await this.order(tx, id);
      const to = previousProductionStage(order.stage);
      if (!to) throw wrongState();
      const moved = await moveProductionOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        from: order.stage,
        to,
        note: body.reason,
      });
      if (!moved) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  /** Gives the order up, with the reason. It stays on record. */
  @RequirePermissions("production.manage")
  @AuditEntity({ type: "production_order" })
  @Post("production-orders/:id/cancel")
  @HttpCode(200)
  @ApiZodBody(productionCancelSchema)
  @ApiZodResponse(200, orderView)
  async cancel(
    @Param("id", idParam) id: string,
    @ZodBody(productionCancelSchema) body: z.infer<typeof productionCancelSchema>,
  ): Promise<OrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const order = await this.order(tx, id);
      if (order.stage === "dispatched" || order.stage === "cancelled") throw wrongState();
      const moved = await moveProductionOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        id,
        from: order.stage,
        to: "cancelled",
        note: body.reason,
      });
      if (!moved) throw wrongState();
      return this.view(tx, await this.order(tx, id));
    });
  }

  private async putCutList(
    tx: TenantTx,
    id: string,
    parts: z.infer<typeof cutListSchema>["parts"],
  ): Promise<OrderView> {
    const v = this.viewer();
    const order = await this.order(tx, id);
    if (order.stage === "dispatched" || order.stage === "cancelled") throw wrongState();
    await setCutList(tx, { tenantId: v.tenantId, userId: v.userId, productionOrderId: id, parts });
    return this.view(tx, await this.order(tx, id));
  }

  /** Replaces the order's cut list as a whole. An empty list takes it away. */
  @RequirePermissions("production.manage")
  @AuditEntity({ type: "production_order" })
  @Put("production-orders/:id/cut-list")
  @ApiZodBody(cutListSchema)
  @ApiZodResponse(200, orderView)
  async cutList(
    @Param("id", idParam) id: string,
    @ZodBody(cutListSchema) body: z.infer<typeof cutListSchema>,
  ): Promise<OrderView> {
    return this.tdb.run((tx) => this.putCutList(tx, id, body.parts));
  }

  /**
   * Replaces the order's cut list with the rows of a CSV file, in the columns of the export. Nothing is kept
   * when a row is wrong: the answer says which row of the file, and what is wrong with it.
   */
  @RequirePermissions("production.manage")
  @AuditEntity({ type: "production_order" })
  @Post("production-orders/:id/cut-list/import")
  @HttpCode(200)
  @ApiZodBody(cutListImportSchema)
  @ApiZodResponse(200, orderView)
  async importCutList(
    @Param("id", idParam) id: string,
    @ZodBody(cutListImportSchema) body: z.infer<typeof cutListImportSchema>,
  ): Promise<OrderView> {
    const read = parseCutListCsv(body.csv);
    if (!read.ok)
      throw new BadRequestException({
        code: "cut_list_invalid",
        message: "The file cannot be read as a cut list",
        details: { problem: read.problem, ...(read.line === undefined ? {} : { line: read.line }) },
      });
    return this.tdb.run((tx) => this.putCutList(tx, id, read.parts));
  }

  /** The cut list as a CSV file for the factory. */
  @RequirePermissions("production.read")
  @Get("production-orders/:id/cut-list.csv")
  @ApiProduces("text/csv")
  @ApiResponse({ status: 200, description: "The cut list, one part per row, sizes in millimetres" })
  async cutListFile(
    @Param("id", idParam) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const order = await this.tdb.run((tx) => this.order(tx, id));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="cut-list-${order.number.replace(/[^A-Za-z0-9-]+/g, "-")}.csv"`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return cutListCsv(order.parts);
  }
}
