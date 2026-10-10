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
  Res,
  type StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  CalcError,
  changeOrderValue,
  currencyExponent,
  InvoiceError,
  moneyFromDecimal,
  sumAmounts,
  type InvoiceAmounts,
  type TaxContext,
} from "@designos/calc";
import {
  CHANGE_EFFECTS,
  CHANGE_ORDER_STATUSES,
  changeOrderSchema,
  createChangeOrderSchema,
  contractValueSchema,
  formatChangeOrderNumber,
  signChangeOrderSchema,
  type ChangeOrderLine,
} from "@designos/config";
import {
  convertChangeRequest,
  createChangeOrder,
  deleteChangeOrder,
  findChangeOrders,
  findContracts,
  findProjects,
  getQuoteVersion,
  lockContract,
  signChangeOrder,
  updateChangeOrder,
  type ChangeOrderRow,
  type ContractRow,
  type TenantTx,
} from "@designos/db";
import { LOCALES } from "@designos/i18n/locales";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import type { ChangeOrderDocumentInput } from "@designos/pdf-templates";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { storedAmounts, toAmounts } from "../billing/amounts.js";
import { contractPlan } from "../billing/contract-plan.js";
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
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const STEPS = ["edit", "delete", "sign"] as const;
const changeOrderView = z.object({
  id: z.uuid(),
  /** "CO-1": counted per contract. */
  number: z.string(),
  title: z.string(),
  status: z.enum(CHANGE_ORDER_STATUSES),
  projectId: z.uuid(),
  contractId: z.uuid(),
  contractNumber: z.string(),
  currency: z.string().length(3),
  /** The lines as they were typed: what, how much (major units), and whether it is added or taken off. */
  lines: z.array(z.object({ description: z.string(), amount: z.string(), effect: z.enum(CHANGE_EFFECTS) })),
  /** What it does to the contract's value: taxable amount per rate, each tax, and the total; below nothing when it takes off more. */
  amounts: contractValueSchema,
  totalMinor: z.number().int(),
  /** What the contract is worth before and after it: as it stands for a draft, as it was for a signed one. */
  valueBeforeMinor: z.number().int(),
  valueAfterMinor: z.number().int(),
  history: z.object({
    createdAt: z.iso.datetime(),
    createdBy: z.string().nullable(),
    signedAt: z.iso.datetime().nullable(),
    signedByName: z.string().nullable(),
    signedRecordedBy: z.string().nullable(),
  }),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(STEPS)),
});
type ChangeOrderView = z.infer<typeof changeOrderView>;
const changeOrderList = z.object({
  items: z.array(changeOrderView),
  /** True when the caller may write a change order for this contract now. */
  canAdd: z.boolean(),
});
const removed = z.object({ id: z.uuid() });

/**
 * Change orders (PRD M9; Phase 4 S8). After a contract is signed, its value changes only through a change order:
 * work that is added and work that is taken off. `contracts.write` writes one; `contracts.approve` records that
 * the client agreed, which is when the contract's value changes and what is still to be invoiced follows. What a
 * change order does to the value is worked out by `packages/calc` with the tax of the contract's own quote; this
 * controller never adds, multiplies or rounds money itself. Every mutation is audited by the interceptor.
 */
@ApiTags("contracts")
@Controller()
export class ChangeOrdersController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
  ) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? "",
      seesAllProjects: has("projects.read_all"),
      canWrite: has("contracts.write"),
      canApprove: has("contracts.approve"),
    };
  }

  /** The contract, if the caller can see its project; otherwise "not found", as for the project itself. */
  private async contract(tx: TenantTx, id: string, what = "Contract"): Promise<ContractRow> {
    const v = this.viewer();
    const [contract] = await findContracts(tx, { id });
    const [project] = contract
      ? await findProjects(tx, {
          id: contract.projectId,
          ...(v.seesAllProjects ? {} : { memberUserId: v.userId }),
        })
      : [];
    if (!contract || !project)
      throw new NotFoundException({ code: "not_found", message: `${what} not found` });
    return contract;
  }

  private async order(tx: TenantTx, id: string): Promise<{ order: ChangeOrderRow; contract: ContractRow }> {
    const [order] = await findChangeOrders(tx, { id });
    if (!order) throw new NotFoundException({ code: "not_found", message: "Change order not found" });
    return { order, contract: await this.contract(tx, order.contractId, "Change order") };
  }

  /** The tax the contract's quote was worked out with: a change order is taxed the same way. */
  private async tax(tx: TenantTx, contract: ContractRow): Promise<TaxContext | undefined> {
    const version = await getQuoteVersion(tx, {
      quoteId: contract.quoteId,
      versionNo: contract.quoteVersionNo,
    });
    if (!version) throw new Error("The contract's quote is not readable");
    const tax = version.tax as unknown as TaxContext;
    return tax.regime === "none" ? undefined : tax;
  }

  /** What the lines do to the contract's value, by the engine. A line that is not an amount is refused. */
  private worth(
    contract: ContractRow,
    tax: TaxContext | undefined,
    lines: readonly ChangeOrderLine[],
  ): InvoiceAmounts {
    const refuse = (problem: string, line: number, message: string): never => {
      throw new BadRequestException({ code: "change_order_invalid", message, details: { problem, line } });
    };
    lines.forEach((line, index) => {
      const decimals = line.amount.includes(".") ? (line.amount.split(".")[1]?.length ?? 0) : 0;
      if (decimals > currencyExponent(contract.currency))
        refuse(
          "too_many_decimals",
          index,
          `${contract.currency} has ${String(currencyExponent(contract.currency))} decimals`,
        );
      if (/^[0.]+$/.test(line.amount)) refuse("amount_invalid", index, "A line is for more than nothing");
    });
    const side = (effect: ChangeOrderLine["effect"]) =>
      lines.flatMap((line, index) =>
        line.effect === effect ? [{ id: String(index), amount: line.amount }] : [],
      );
    try {
      return changeOrderValue({
        currency: contract.currency,
        ...(tax ? { tax } : {}),
        added: side("add"),
        removed: side("remove"),
      });
    } catch (err) {
      if (!(err instanceof CalcError)) throw err;
      return refuse(err.code, Number(err.lineId), err.message);
    }
  }

  private steps(order: ChangeOrderRow, contract: ContractRow): (typeof STEPS)[number][] {
    const v = this.viewer();
    if (order.status !== "draft" || contract.status !== "signed") return [];
    return [
      ...(v.canWrite ? (["edit", "delete"] as const) : []),
      ...(v.canApprove ? (["sign"] as const) : []),
    ];
  }

  private async views(
    tx: TenantTx,
    contract: ContractRow,
    orders: readonly ChangeOrderRow[],
  ): Promise<ChangeOrderView[]> {
    const people = orders
      .flatMap((o) => [o.createdBy, o.signedRecordedBy])
      .filter((id): id is string => id !== null);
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
    const value = toAmounts(contract.value, contract.currency);
    return orders.map((order) => ({
      id: order.id,
      number: formatChangeOrderNumber(order.seq),
      title: order.title,
      status: order.status,
      projectId: order.projectId,
      contractId: order.contractId,
      contractNumber: order.contractNumber,
      currency: order.currency,
      lines: order.lines,
      amounts: order.amounts,
      totalMinor: order.totalMinor,
      // A draft is shown against the contract as it stands; the engine adds its figures to the value's.
      valueBeforeMinor: order.valueBeforeMinor ?? contract.totalMinor,
      valueAfterMinor:
        order.valueAfterMinor ??
        Number(sumAmounts(contract.currency, [value, toAmounts(order.amounts, order.currency)]).total.minor),
      history: {
        createdAt: order.createdAt.toISOString(),
        createdBy: name(order.createdBy),
        signedAt: order.signedAt?.toISOString() ?? null,
        signedByName: order.signedByName,
        signedRecordedBy: name(order.signedRecordedBy),
      },
      actions: this.steps(order, contract),
    }));
  }

  private async view(tx: TenantTx, id: string): Promise<ChangeOrderView> {
    const { order, contract } = await this.order(tx, id);
    const [view] = await this.views(tx, contract, [order]);
    if (!view) throw new Error("The change order was not readable");
    return view;
  }

  private notSigned(): ConflictException {
    return new ConflictException({
      code: "contract_not_signed",
      message: "A change order is for a contract that is signed",
    });
  }

  private wrongState(): ConflictException {
    return new ConflictException({
      code: "change_order_wrong_state",
      message: "Only a change order that is still a draft can be changed",
    });
  }

  @RequirePermissions("contracts.read")
  @Get("contracts/:id/change-orders")
  @ApiZodResponse(200, changeOrderList)
  async ofContract(@Param("id", idParam) contractId: string): Promise<z.infer<typeof changeOrderList>> {
    return this.tdb.run(async (tx) => {
      const contract = await this.contract(tx, contractId);
      const orders = await findChangeOrders(tx, { contractId });
      return {
        items: await this.views(tx, contract, orders),
        canAdd: this.viewer().canWrite && contract.status === "signed",
      };
    });
  }

  @RequirePermissions("contracts.read")
  @Get("change-orders/:id")
  @ApiZodResponse(200, changeOrderView)
  async get(@Param("id", idParam) id: string): Promise<ChangeOrderView> {
    return this.tdb.run((tx) => this.view(tx, id));
  }

  /**
   * Writes a change order in draft for a signed contract. Nothing changes until the client has agreed to it. It
   * may name the change request it comes from.
   */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "change_order" })
  @Post("contracts/:id/change-orders")
  @ApiZodBody(createChangeOrderSchema)
  @ApiZodResponse(201, changeOrderView, "Created")
  async create(
    @Param("id", idParam) contractId: string,
    @ZodBody(createChangeOrderSchema) body: z.infer<typeof createChangeOrderSchema>,
  ): Promise<ChangeOrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const contract = await this.contract(tx, contractId);
      if (contract.status !== "signed") throw this.notSigned();
      const amounts = this.worth(contract, await this.tax(tx, contract), body.lines);
      const made = await createChangeOrder(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        projectId: contract.projectId,
        contractId,
        title: body.title,
        lines: body.lines,
        currency: contract.currency,
        amounts: storedAmounts(amounts),
      });
      // It takes up a change request of the same project (Phase 5 S8): that request is then no longer open.
      if (
        body.changeRequestId &&
        !(await convertChangeRequest(tx, {
          id: body.changeRequestId,
          projectId: contract.projectId,
          changeOrderId: made.id,
          userId: v.userId || null,
        }))
      )
        throw new ConflictException({
          code: "change_request_decided",
          message: "This change request is not open any more, or is not this project's",
        });
      return this.view(tx, made.id);
    });
  }

  /** Rewrites a change order that is still a draft, as a whole. */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "change_order" })
  @Put("change-orders/:id")
  @ApiZodBody(changeOrderSchema)
  @ApiZodResponse(200, changeOrderView)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(changeOrderSchema) body: z.infer<typeof changeOrderSchema>,
  ): Promise<ChangeOrderView> {
    return this.tdb.run(async (tx) => {
      const { order, contract } = await this.order(tx, id);
      if (order.status !== "draft") throw this.wrongState();
      const amounts = this.worth(contract, await this.tax(tx, contract), body.lines);
      const changed = await updateChangeOrder(tx, {
        id,
        title: body.title,
        lines: body.lines,
        amounts: storedAmounts(amounts),
      });
      if (!changed) throw this.wrongState();
      return this.view(tx, id);
    });
  }

  /** Removes a change order that was never signed. */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "change_order" })
  @Delete("change-orders/:id")
  @ApiResponse({ status: 200, description: "Removed" })
  @ApiZodResponse(200, removed)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.order(tx, id);
      if (!(await deleteChangeOrder(tx, id))) throw this.wrongState();
      return { id };
    });
  }

  /**
   * Records that the client agreed to the change order: who, and on which day (today unless given; never a day to
   * come). The contract is from now on worth its value with the change order's figures added, and what is still to
   * be invoiced follows. A change that would leave the contract worth less than has been invoiced is refused: what
   * was invoiced too much is taken back with a credit note first.
   */
  @RequirePermissions("contracts.approve")
  @AuditEntity({ type: "change_order" })
  @Post("change-orders/:id/sign")
  @HttpCode(200)
  @ApiZodBody(signChangeOrderSchema)
  @ApiZodResponse(200, changeOrderView)
  async sign(
    @Param("id", idParam) id: string,
    @ZodBody(signChangeOrderSchema) body: z.infer<typeof signChangeOrderSchema>,
  ): Promise<ChangeOrderView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const found = await this.order(tx, id);
      const tenant = await tx.tenants.findUnique({ where: { id: v.tenantId }, select: { timezone: true } });
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" }).format(
        new Date(),
      );
      if (body.signedOn && body.signedOn > today) {
        throw new ConflictException({
          code: "signed_in_future",
          message: "The day of signing cannot be a day to come",
        });
      }
      // From here on nothing else changes the contract's value or raises an invoice on it until this is done.
      await lockContract(tx, found.contract.id);
      const { order, contract } = await this.order(tx, id);
      if (contract.status !== "signed") throw this.notSigned();
      if (order.status !== "draft") throw this.wrongState();
      const change = this.worth(contract, await this.tax(tx, contract), order.lines);
      const value = sumAmounts(contract.currency, [toAmounts(contract.value, contract.currency), change]);
      try {
        // Tried out against what has been invoiced: the engine refuses a value below it, in total or at any rate.
        await contractPlan(tx, contract, value);
      } catch (err) {
        if (!(err instanceof InvoiceError) || err.code !== "over_invoiced") throw err;
        throw new ConflictException({
          code: "over_invoiced",
          message:
            "More has been invoiced than the contract would then be worth: take it back with a credit note first",
        });
      }
      const signed = await signChangeOrder(tx, {
        id,
        contractId: contract.id,
        userId: v.userId || null,
        signedByName: body.signedByName,
        // An earlier day is kept as that day's noon, which is the same day in every time zone a workspace is in.
        ...(body.signedOn && body.signedOn < today
          ? { signedAt: new Date(`${body.signedOn}T12:00:00.000Z`) }
          : {}),
        amounts: storedAmounts(change),
        valueBeforeMinor: contract.totalMinor,
        value: storedAmounts(value),
      });
      if (!signed) throw this.wrongState();
      return this.view(tx, id);
    });
  }

  /** "C-2026-0001-CO-1-en.pdf": named after the contract and the change order. */
  private fileName(order: ChangeOrderRow, locale: string): string {
    return printedFileName(
      `${order.contractNumber}-${formatChangeOrderNumber(order.seq)}`,
      locale,
      "change-order",
    );
  }

  /**
   * Asks for the change order as a PDF: to hand to the client to sign while it is a draft ("Draft" across it), and
   * as the record of what was agreed afterwards. Nothing is worked out here: the figures are the ones kept.
   */
  @RequirePermissions("contracts.read")
  @AuditEntity({ type: "change_order_document" })
  @Post("change-orders/:id/pdf")
  @HttpCode(202)
  @ApiZodBody(printRequest)
  @ApiZodResponse(202, printedView, "Accepted")
  async requestPdf(
    @Param("id", idParam) id: string,
    @ZodBody(printRequest) body: z.infer<typeof printRequest>,
  ): Promise<PrintedView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { order, contract } = await this.order(tx, id);
      const [view] = await this.views(tx, contract, [order]);
      if (!view) throw new Error("The change order was not readable");
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { name: true, default_locale: true, region: true, timezone: true },
      });
      const locale = body.locale ?? LOCALES.find((l) => l === tenant?.default_locale) ?? "en";
      const [project] = await findProjects(tx, { id: contract.projectId });
      if (!project) throw new NotFoundException({ code: "not_found", message: "Change order not found" });
      const { letterhead, logo } = await readLetterhead(tx);
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" });
      const p = project.property;
      const place = [p?.locality, p?.city].filter((part): part is string => !!part).join(", ");
      const document: ChangeOrderDocumentInput = {
        locale,
        letterhead: { name: tenant?.name ?? "", logo: null, ...letterhead },
        to: {
          name: project.client.name,
          lines: [
            p?.addressLine1,
            p?.addressLine2,
            [place, p?.postalCode].filter((part): part is string => !!part).join(" "),
          ].filter((line): line is string => !!line),
        },
        number: view.number,
        title: order.title,
        date: day.format(order.createdAt),
        contract: { number: contract.number, date: day.format(contract.signedAt ?? contract.createdAt) },
        final: order.status === "signed",
        currency: order.currency,
        lines: order.lines.map((line) => ({
          description: line.description,
          effect: line.effect,
          // What was typed, written in minor units: no figure is made here.
          amountMinor: Number(moneyFromDecimal(line.amount, order.currency).minor),
        })),
        change: {
          taxableMinor: order.amounts.taxableMinor,
          components: order.amounts.groups.flatMap((group) => group.components),
          totalMinor: order.totalMinor,
        },
        valueBeforeMinor: view.valueBeforeMinor,
        valueAfterMinor: view.valueAfterMinor,
        afterInWords: amountInWords(
          BigInt(view.valueAfterMinor),
          order.currency,
          wordsSystemFor(locale, tenant?.region ?? ""),
        ),
        signed:
          order.status === "signed" && order.signedAt && order.signedByName
            ? { byName: order.signedByName, on: day.format(order.signedAt) }
            : null,
      };
      const row = await this.printed.request(tx, {
        kind: "change_order",
        entityId: id,
        locale,
        input: {
          document,
          logo: logo ? { key: logo.key, sha256: logo.sha256, contentType: logo.contentType } : null,
        },
      });
      return this.printed.view(row, this.fileName(order, locale));
    });
  }

  @RequirePermissions("contracts.read")
  @Get("change-orders/:id/pdf/:documentId")
  @ApiZodResponse(200, printedView)
  async pdfState(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      const { order } = await this.order(tx, id);
      const row = await this.printed.find(tx, "change_order", id, documentId);
      return this.printed.view(row, this.fileName(order, row.locale));
    });
  }

  @RequirePermissions("contracts.read")
  @Get("change-orders/:id/pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async pdfFile(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { order, row } = await this.tdb.run(async (tx) => ({
      order: (await this.order(tx, id)).order,
      row: await this.printed.find(tx, "change_order", id, documentId),
    }));
    return this.printed.send(res, row, this.fileName(order, row.locale));
  }
}
