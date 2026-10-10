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
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { CalcError, money, moneyToFixed, offerValue, packsToCover } from "@designos/calc";
import {
  financialYearOf,
  formatDocumentNumber,
  PURCHASE_ORDER_STATUSES,
  purchaseOrderSchema,
  QUANTITY_UNITS,
  RFQ_STATUSES,
  RFQ_VENDOR_STATUSES,
  rfqAnswerSchema,
  rfqSchema,
  rfqVendorSchema,
  type RfqAnswerInput,
  type RfqInput,
} from "@designos/config";
import {
  addRfqVendor,
  answerRfq,
  createPurchaseOrder,
  createRfq,
  deleteRfq,
  findCatalogItems,
  findProjects,
  findRfqs,
  findVendors,
  linkRfqOrder,
  removeRfqVendor,
  setRfqStatus,
  type RfqRow,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { financialYearStart, readBillingSettings } from "../billing/billing-settings.controller.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { buyingWorkspace, purchaseOrderWrite, readPurchasingSettings } from "./purchase-orders.controller.js";

const idParam = new ZodValidationPipe(z.uuid());

const STEPS = ["ask", "answer", "order", "close", "reopen", "delete"] as const;
const summary = z.object({
  id: z.uuid(),
  number: z.string(),
  status: z.enum(RFQ_STATUSES),
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  currency: z.string().length(3),
  neededBy: z.iso.date().nullable(),
  createdAt: z.iso.datetime(),
  /** How many lines it has, how many vendors were asked, and how many of them have answered with prices. */
  lineCount: z.number().int(),
  vendorCount: z.number().int(),
  answeredCount: z.number().int(),
});
const rfqList = z.object({ items: z.array(summary) });
const rfqView = summary.extend({
  notes: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      catalogItemId: z.uuid(),
      description: z.string(),
      unit: z.enum(QUANTITY_UNITS),
      /** What is needed, in the item's own unit. */
      quantity: z.string(),
    }),
  ),
  vendors: z.array(
    z.object({
      /** Of the asking, not of the vendor: answers and orders are addressed by it. */
      id: z.uuid(),
      vendor: z.object({ id: z.uuid(), name: z.string() }),
      status: z.enum(RFQ_VENDOR_STATUSES),
      answeredOn: z.iso.date().nullable(),
      leadDays: z.number().int().nullable(),
      note: z.string().nullable(),
      offers: z.array(
        z.object({
          lineId: z.uuid(),
          /** Of one pack, before tax, and what a pack holds. */
          priceMinor: z.number().int(),
          packSize: z.string(),
          packLabel: z.string().nullable(),
          /** The whole packs that cover what is needed, and what they come to. */
          packs: z.string(),
          amountMinor: z.number().int(),
          /** No other answer covers this line for less. */
          lowest: z.boolean(),
        }),
      ),
      /** What the answer comes to for the lines it prices, before tax; null until there are prices. */
      totalMinor: z.number().int().nullable(),
      /** It prices every line. */
      complete: z.boolean(),
      /** Of the answers that price every line, none comes to less. */
      cheapest: z.boolean(),
      /** The purchase order that was made from it. */
      order: z
        .object({ id: z.uuid(), number: z.string().nullable(), status: z.enum(PURCHASE_ORDER_STATUSES) })
        .nullable(),
      /** An order can be made from it now. */
      canOrder: z.boolean(),
    }),
  ),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(STEPS)),
});
type RfqView = z.infer<typeof rfqView>;
const listQuery = z.object({
  status: z.enum(RFQ_STATUSES).optional(),
  projectId: z.uuid().optional(),
});
const removed = z.object({ id: z.uuid() });
const ordered = z.object({
  /** The draft purchase order that was made. */
  id: z.uuid(),
  rfqId: z.uuid(),
});

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });
const closed = (): ConflictException =>
  new ConflictException({ code: "rfq_closed", message: "This request is closed" });

/**
 * Requests for prices (PRD M11, Phase 5 S4). Whoever buys (`purchases.write`) lists what is needed, notes which
 * vendors were asked and what each answered, and makes a draft purchase order from the answer that is taken. The
 * answers are compared by what they come to for what is needed: whole packs that cover each quantity, times the
 * price of a pack, before tax. Those figures are `packages/calc`'s; this controller only compares them. The
 * program does not write to the vendors: asking is done by the firm, as it does today. Every mutation is audited.
 */
@ApiTags("procurement")
@Controller()
export class RfqsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer() {
    const ctx = requestContext.require();
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      canWrite: ctx.permissions?.has("purchases.write") ?? false,
    };
  }

  private async rfq(tx: TenantTx, id: string): Promise<RfqRow> {
    const [rfq] = await findRfqs(tx, { id });
    if (!rfq) throw notFound("Request for prices");
    return rfq;
  }

  private toSummary(rfq: RfqRow): z.infer<typeof summary> {
    return {
      id: rfq.id,
      number: rfq.number,
      status: rfq.status,
      project: rfq.projectId && rfq.projectName ? { id: rfq.projectId, name: rfq.projectName } : null,
      currency: rfq.currency,
      neededBy: rfq.neededBy,
      createdAt: rfq.createdAt.toISOString(),
      lineCount: rfq.lineCount,
      vendorCount: rfq.vendorCount,
      answeredCount: rfq.answeredCount,
    };
  }

  private view(rfq: RfqRow): RfqView {
    const v = this.viewer();
    const open = rfq.status === "open";
    const needed = new Map(rfq.lines.map((line) => [line.id, line.quantity]));
    const worked = rfq.vendors.map((asked) => {
      if (asked.status !== "answered" || asked.offers.length === 0) return null;
      return offerValue(
        rfq.currency,
        asked.offers.map((offer) => ({
          id: offer.lineId,
          needed: needed.get(offer.lineId) ?? "0",
          // The price as the engine reads it: major units, written from the minor units that are kept.
          price: moneyToFixed(money(BigInt(offer.priceMinor), rfq.currency)),
          packSize: offer.packSize,
        })),
      );
    });
    // Comparing only: the least a line is offered for, and the least a whole answer comes to.
    const least = (amounts: bigint[]): bigint | null =>
      amounts.length === 0 ? null : amounts.reduce((a, b) => (b < a ? b : a));
    const lowestOfLine = new Map(
      rfq.lines.map((line) => [
        line.id,
        least(
          worked.flatMap((w) =>
            w ? w.lines.filter((l) => l.id === line.id).map((l) => l.amount.minor) : [],
          ),
        ),
      ]),
    );
    const complete = worked.map((w) => w !== null && w.lines.length === rfq.lines.length);
    const lowestTotal = least(worked.flatMap((w, i) => (w && complete[i] ? [w.total.minor] : [])));
    const steps = new Set<(typeof STEPS)[number]>();
    if (v.canWrite) {
      if (open) {
        steps.add("ask");
        if (rfq.vendors.length > 0) steps.add("answer");
        if (worked.some((w) => w !== null)) steps.add("order");
        steps.add("close");
      } else steps.add("reopen");
      if (!rfq.vendors.some((asked) => asked.order !== null)) steps.add("delete");
    }
    return {
      ...this.toSummary(rfq),
      notes: rfq.notes,
      lines: rfq.lines,
      vendors: rfq.vendors.map((asked, i) => {
        const w = worked[i] ?? null;
        return {
          id: asked.id,
          vendor: { id: asked.vendorId, name: asked.vendorName },
          status: asked.status,
          answeredOn: asked.answeredOn,
          leadDays: asked.leadDays,
          note: asked.note,
          offers: asked.offers.map((offer) => {
            const line = w?.lines.find((l) => l.id === offer.lineId);
            return {
              ...offer,
              packs: line?.packs ?? "0",
              amountMinor: Number(line?.amount.minor ?? 0n),
              lowest: line !== undefined && line.amount.minor === lowestOfLine.get(offer.lineId),
            };
          }),
          totalMinor: w ? Number(w.total.minor) : null,
          complete: complete[i] ?? false,
          cheapest: w !== null && (complete[i] ?? false) && w.total.minor === lowestTotal,
          order: asked.order,
          canOrder:
            v.canWrite && open && w !== null && (asked.order === null || asked.order.status === "cancelled"),
        };
      }),
      actions: STEPS.filter((step) => steps.has(step)),
    };
  }

  private async vendor(tx: TenantTx, id: string): Promise<void> {
    const [vendor] = await findVendors(tx, { id });
    if (!vendor)
      throw new BadRequestException({ code: "no_such_vendor", message: "There is no such vendor" });
    if (!vendor.active)
      throw new ConflictException({ code: "vendor_off", message: "This vendor is switched off" });
  }

  @RequirePermissions("purchases.read")
  @Get("rfqs")
  @ApiZodResponse(200, rfqList)
  async list(
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ): Promise<z.infer<typeof rfqList>> {
    const rows = await this.tdb.run((tx) =>
      findRfqs(tx, {
        ...(q.status ? { status: q.status } : {}),
        ...(q.projectId ? { projectId: q.projectId } : {}),
      }),
    );
    return { items: rows.map((row) => this.toSummary(row)) };
  }

  /** Writes a request: what is needed, and which vendors are asked. It gets its number at once. */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "rfq" })
  @Post("rfqs")
  @ApiZodBody(rfqSchema)
  @ApiZodResponse(201, rfqView, "Created")
  async create(@ZodBody(rfqSchema) body: RfqInput): Promise<RfqView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const tenant = await buyingWorkspace(tx, v.tenantId);
      if (body.projectId) {
        const [project] = await findProjects(tx, { id: body.projectId });
        if (!project)
          throw new BadRequestException({ code: "no_such_project", message: "There is no such project" });
      }
      const items = new Map<string, { name: string; unit: string }>();
      for (const id of new Set(body.lines.map((line) => line.catalogItemId))) {
        const [item] = await findCatalogItems(tx, { id });
        if (!item)
          throw new BadRequestException({ code: "no_such_item", message: "The catalogue has no such item" });
        items.set(id, { name: item.name, unit: item.unit });
      }
      for (const id of body.vendorIds) await this.vendor(tx, id);
      const billing = await readBillingSettings(tx);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
      const period = financialYearOf(today, financialYearStart(billing, tenant.region));
      const prefix = (await readPurchasingSettings(tx)).prefixes.rfq;
      const made = await createRfq(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        period,
        number: (sequence) => formatDocumentNumber(prefix, period, sequence),
        rfq: {
          projectId: body.projectId ?? null,
          currency: tenant.currency,
          neededBy: body.neededBy ?? null,
          notes: body.notes ?? null,
          lines: body.lines.map((line) => ({
            catalogItemId: line.catalogItemId,
            description: items.get(line.catalogItemId)?.name ?? "",
            unit: items.get(line.catalogItemId)?.unit ?? "no",
            quantity: line.quantity,
          })),
          vendorIds: body.vendorIds,
        },
      });
      return this.view(await this.rfq(tx, made.id));
    });
  }

  /** One request with its answers side by side. */
  @RequirePermissions("purchases.read")
  @Get("rfqs/:id")
  @ApiZodResponse(200, rfqView)
  async get(@Param("id", idParam) id: string): Promise<RfqView> {
    return this.tdb.run(async (tx) => this.view(await this.rfq(tx, id)));
  }

  /** Removes a request no order was made from. */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "rfq" })
  @Delete("rfqs/:id")
  @HttpCode(200)
  @ApiZodResponse(200, removed)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      const gone = await deleteRfq(tx, id);
      if (gone === "in_use")
        throw new ConflictException({
          code: "rfq_in_use",
          message: "An order was made from this request: close it instead",
        });
      if (!gone) throw notFound("Request for prices");
      return { id };
    });
  }

  /** Notes one more vendor that was asked. */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "rfq" })
  @Post("rfqs/:id/vendors")
  @HttpCode(200)
  @ApiZodBody(rfqVendorSchema)
  @ApiZodResponse(200, rfqView)
  async ask(
    @Param("id", idParam) id: string,
    @ZodBody(rfqVendorSchema) body: z.infer<typeof rfqVendorSchema>,
  ): Promise<RfqView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const rfq = await this.rfq(tx, id);
      if (rfq.status !== "open") throw closed();
      await this.vendor(tx, body.vendorId);
      const added = await addRfqVendor(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        rfqId: id,
        vendorId: body.vendorId,
      });
      if (!added)
        throw new ConflictException({ code: "already_asked", message: "This vendor was asked already" });
      return this.view(await this.rfq(tx, id));
    });
  }

  /** Takes a vendor off the request, with its answer. Not once an order was made from it. */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "rfq" })
  @Delete("rfqs/:id/vendors/:askedId")
  @HttpCode(200)
  @ApiZodResponse(200, rfqView)
  async unask(
    @Param("id", idParam) id: string,
    @Param("askedId", idParam) askedId: string,
  ): Promise<RfqView> {
    return this.tdb.run(async (tx) => {
      const rfq = await this.rfq(tx, id);
      if (rfq.status !== "open") throw closed();
      const asked = rfq.vendors.find((one) => one.id === askedId);
      if (!asked) throw notFound("Asked vendor");
      if (asked.order !== null || !(await removeRfqVendor(tx, { rfqId: id, id: askedId })))
        throw new ConflictException({
          code: "rfq_answer_in_use",
          message: "An order was made from this answer",
        });
      return this.view(await this.rfq(tx, id));
    });
  }

  /**
   * Records what a vendor answered, as a whole: the price of a pack and what a pack holds for the lines it can
   * supply, or that it cannot supply. What was recorded for it before is replaced.
   */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "rfq" })
  @Put("rfqs/:id/vendors/:askedId/answer")
  @ApiZodBody(rfqAnswerSchema)
  @ApiZodResponse(200, rfqView)
  async answer(
    @Param("id", idParam) id: string,
    @Param("askedId", idParam) askedId: string,
    @ZodBody(rfqAnswerSchema) body: RfqAnswerInput,
  ): Promise<RfqView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const rfq = await this.rfq(tx, id);
      if (rfq.status !== "open") throw closed();
      const asked = rfq.vendors.find((one) => one.id === askedId);
      if (!asked) throw notFound("Asked vendor");
      if (asked.order !== null && asked.order.status !== "cancelled")
        throw new ConflictException({
          code: "rfq_answer_in_use",
          message: "An order was made from this answer",
        });
      const tenant = await buyingWorkspace(tx, v.tenantId);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
      const outcome = await answerRfq(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        rfqId: id,
        id: askedId,
        answer: {
          status: body.declined ? "declined" : "answered",
          answeredOn: body.answeredOn ?? today,
          leadDays: body.leadDays ?? null,
          note: body.note ?? null,
          offers: body.offers.map((offer) => ({
            lineId: offer.lineId,
            priceMinor: offer.priceMinor,
            packSize: offer.packSize,
            packLabel: offer.packLabel ?? null,
          })),
        },
      });
      if (outcome === "not_found") throw notFound("Asked vendor");
      if (outcome === "no_such_line")
        throw new BadRequestException({ code: "no_such_line", message: "The request has no such line" });
      try {
        return this.view(await this.rfq(tx, id));
      } catch (err) {
        if (!(err instanceof CalcError)) throw err;
        // Figures the engine cannot work with: nothing of the answer is kept.
        throw new BadRequestException({
          code: "rfq_answer_invalid",
          message: err.message,
          details: { problem: err.code },
        });
      }
    });
  }

  /**
   * Makes a draft purchase order from an answer: the vendor, the request's project, and for every line the vendor
   * priced the whole packs that cover what is needed, at the price it gave. The order is a draft like any other:
   * where it goes, its tax and its approval are settled there.
   */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "purchase_order" })
  @Post("rfqs/:id/vendors/:askedId/order")
  @ApiZodResponse(201, ordered, "Created")
  async order(
    @Param("id", idParam) id: string,
    @Param("askedId", idParam) askedId: string,
  ): Promise<z.infer<typeof ordered>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const rfq = await this.rfq(tx, id);
      if (rfq.status !== "open") throw closed();
      const asked = rfq.vendors.find((one) => one.id === askedId);
      if (!asked) throw notFound("Asked vendor");
      if (asked.status !== "answered" || asked.offers.length === 0)
        throw new ConflictException({ code: "rfq_no_prices", message: "This vendor has given no prices" });
      const taken = (): ConflictException =>
        new ConflictException({
          code: "rfq_answer_in_use",
          message: "An order was made from this answer already",
        });
      if (asked.order !== null && asked.order.status !== "cancelled") throw taken();
      const lines = asked.offers.flatMap((offer) => {
        const line = rfq.lines.find((one) => one.id === offer.lineId);
        return line === undefined
          ? []
          : [
              {
                catalogItemId: line.catalogItemId,
                packs: packsToCover(line.quantity, offer.packSize),
                packSize: offer.packSize,
                packLabel: offer.packLabel,
                priceMinor: offer.priceMinor,
              },
            ];
      });
      const made = await createPurchaseOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        order: await purchaseOrderWrite(
          tx,
          v,
          purchaseOrderSchema.parse({ vendorId: asked.vendorId, projectId: rfq.projectId, lines }),
        ),
      });
      if (!(await linkRfqOrder(tx, { rfqId: id, id: askedId, purchaseOrderId: made.id }))) throw taken();
      return { id: made.id, rfqId: id };
    });
  }

  /** Closes a request that is done with: nothing more is asked, answered or ordered on it. */
  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "rfq" })
  @Post("rfqs/:id/close")
  @HttpCode(200)
  @ApiZodResponse(200, rfqView)
  async close(@Param("id", idParam) id: string): Promise<RfqView> {
    return this.tdb.run(async (tx) => {
      await this.rfq(tx, id);
      if (!(await setRfqStatus(tx, { id, from: "open", to: "closed" }))) throw closed();
      return this.view(await this.rfq(tx, id));
    });
  }

  @RequirePermissions("purchases.write")
  @AuditEntity({ type: "rfq" })
  @Post("rfqs/:id/reopen")
  @HttpCode(200)
  @ApiZodResponse(200, rfqView)
  async reopen(@Param("id", idParam) id: string): Promise<RfqView> {
    return this.tdb.run(async (tx) => {
      await this.rfq(tx, id);
      if (!(await setRfqStatus(tx, { id, from: "closed", to: "open" })))
        throw new ConflictException({ code: "rfq_open", message: "This request is open" });
      return this.view(await this.rfq(tx, id));
    });
  }
}
