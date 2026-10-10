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
  Query,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  InvoiceError,
  money,
  moneySummary,
  payableNow,
  paymentState,
  retentionOn,
  splitValue,
  subMoney,
  sumMoney,
  upiPaymentUri,
} from "@designos/calc";
import {
  ageing,
  AGEING_BUCKETS,
  cancelInvoiceSchema,
  contractValueSchema,
  createInvoiceSchema,
  financialYearOf,
  formatDocumentNumber,
  INVOICE_KINDS,
  INVOICE_STATUSES,
  invoiceDetailsSchema,
  issueInvoiceSchema,
  type InvoiceDetails,
} from "@designos/config";
import {
  cancelInvoice,
  createInvoice,
  deleteDocuments,
  deleteInvoice,
  findContracts,
  findInvoiceBalances,
  findInvoices,
  findProjects,
  getDocument,
  getQuoteVersion,
  issueInvoice,
  lockContract,
  requestDocument,
  type ContractRow,
  type DocumentRow,
  type InvoiceBalanceRow,
  type InvoiceRow,
  type TenantTx,
} from "@designos/db";
import { LOCALES, type Locale } from "@designos/i18n/locales";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import type { ObjectStore } from "@designos/integrations-storage";
import type { InvoiceDocumentInput } from "@designos/pdf-templates";
import { createHash } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import type { JobQueue } from "../imports/job-queue.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { hashStable } from "../quotes/quote-pdf.js";
import { JOB_QUEUE, STORAGE } from "../tokens.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { storedAmounts, toAmounts } from "./amounts.js";
import { contractPlan, milestonesOf } from "./contract-plan.js";
import { financialYearStart, readBillingSettings } from "./billing-settings.controller.js";

const idParam = new ZodValidationPipe(z.uuid());
const STEPS = ["issue", "cancel", "delete"] as const;

const invoiceSummary = z.object({
  id: z.uuid(),
  kind: z.enum(INVOICE_KINDS),
  status: z.enum(INVOICE_STATUSES),
  /** Given when the invoice is issued; null while it is a draft. */
  number: z.string().nullable(),
  projectId: z.uuid(),
  contractId: z.uuid(),
  contractNumber: z.string(),
  /** Which line of the contract's payment schedule it is for, counted from zero, and that line's name. */
  milestone: z.number().int(),
  label: z.string(),
  currency: z.string().length(3),
  totalMinor: z.number().int(),
  /**
   * The part of the invoice that is held back until handover while the contract's retention is held (nothing once
   * it is released, or when the contract holds none), and what of the invoice is to be paid now.
   */
  retentionHeldMinor: z.number().int(),
  payableNowMinor: z.number().int(),
  issueDate: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
});
const invoiceList = z.object({ items: z.array(invoiceSummary) });
/**
 * A contract's invoices with the lines it is invoiced by: each line of the payment schedule with what it is for
 * now (its invoice with the credit notes taken off, or its share of what is left of the contract's value), and a
 * line beyond the schedule for what is left over when the schedule has none to take it.
 */
const contractInvoiceList = invoiceList.extend({
  milestones: z.array(
    z.object({
      index: z.number().int(),
      label: z.string(),
      percent: z.string().nullable(),
      amountMinor: z.number().int(),
      /** True while the line has no tax invoice. */
      open: z.boolean(),
    }),
  ),
});

const invoiceView = invoiceSummary.extend({
  /** The workspace's time zone, for showing when things happened. */
  timezone: z.string(),
  /** Taxable amount per rate, each tax, the share of the contract's rounding, and the total. */
  amounts: contractValueSchema,
  /** The total in words, the way the workspace writes amounts. */
  amountInWords: z.string(),
  /** What the document says about the firm, the client and how to pay; null while it is a draft. */
  details: invoiceDetailsSchema.nullable(),
  notes: z.string().nullable(),
  /** The text of a UPI payment request for this invoice (what its QR code holds), when the firm has a UPI ID. */
  upiUri: z.string().nullable(),
  /** What the caller may do to the invoice, now. */
  actions: z.array(z.enum(STEPS)),
  history: z.object({
    createdAt: z.iso.datetime(),
    createdBy: z.string().nullable(),
    issuedAt: z.iso.datetime().nullable(),
    issuedBy: z.string().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelledBy: z.string().nullable(),
    cancelReason: z.string().nullable(),
  }),
});
type InvoiceView = z.infer<typeof invoiceView>;

/**
 * Where the money of a contract, or of a project's signed contracts in one currency, stands: what they are worth,
 * what has been invoiced (credit notes taken off) and what is still to be, what was received, and what of the rest
 * is held back until handover or due now.
 */
const moneyView = z.object({
  currency: z.string(),
  /** How many contracts the figures are of. */
  contracts: z.number().int(),
  valueMinor: z.number().int(),
  invoicedMinor: z.number().int(),
  toInvoiceMinor: z.number().int(),
  receivedMinor: z.number().int(),
  outstandingMinor: z.number().int(),
  heldMinor: z.number().int(),
  dueNowMinor: z.number().int(),
});
type MoneyView = z.infer<typeof moneyView>;
const moneyList = z.object({ items: z.array(moneyView) });

/** `all=true` lists the paid invoices too; without it only what is still open. */
const dueQuery = z.object({ all: z.enum(["true", "false"]).optional() });
const dueRow = z.object({
  id: z.uuid(),
  number: z.string(),
  status: z.enum(INVOICE_STATUSES),
  projectId: z.uuid(),
  projectName: z.string(),
  clientName: z.string(),
  contractId: z.uuid(),
  contractNumber: z.string(),
  label: z.string(),
  currency: z.string().length(3),
  issueDate: z.iso.date(),
  dueDate: z.iso.date().nullable(),
  totalMinor: z.number().int(),
  creditedMinor: z.number().int(),
  paidMinor: z.number().int(),
  /** What is still to come in all, and what of it is due now (the rest is held back until handover). */
  outstandingMinor: z.number().int(),
  dueNowMinor: z.number().int(),
  /** How long it has been due today, and the band that is; an invoice with nothing due now is in none. */
  daysOverdue: z.number().int(),
  bucket: z.enum(AGEING_BUCKETS),
});
const dueList = z.object({
  /** "Today" on the workspace's calendar: the day the ages are counted to. */
  today: z.iso.date(),
  items: z.array(dueRow),
  /** What is outstanding per currency and band, with the number of invoices in it. */
  totals: z.array(
    z.object({
      currency: z.string().length(3),
      bucket: z.enum(AGEING_BUCKETS),
      count: z.number().int(),
      outstandingMinor: z.number().int(),
      dueNowMinor: z.number().int(),
    }),
  ),
});

/** In which language to print (the workspace's own unless given). */
const pdfRequest = z.object({ locale: z.enum(LOCALES).optional() }).strict();
const documentView = z.object({
  id: z.uuid(),
  /** `pending` while the worker is printing it, `ready` when the file can be fetched, `failed` when it could not be made. */
  status: z.enum(["pending", "ready", "failed"]),
  locale: z.enum(LOCALES),
  /** The name the downloaded file gets. */
  fileName: z.string(),
  bytes: z.number().int().nullable(),
  pages: z.number().int().nullable(),
  sha256: z.string().nullable(),
});
type DocumentView = z.infer<typeof documentView>;

/** "INV-26-27-0001-en.pdf": the name a downloaded file gets. Only plain characters, whatever the number holds. */
const pdfFileName = (number: string | null, locale: string): string =>
  `${(number ?? "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "invoice"}-${locale}.pdf`;

/** `released`: the ids of the contracts whose retention is released, so that nothing is held on their invoices. */
const toSummary = (i: InvoiceRow, released: ReadonlySet<string>): z.infer<typeof invoiceSummary> => {
  const held = money(BigInt(released.has(i.contractId) ? 0 : i.retentionMinor), i.currency);
  return {
    ...plain(i),
    retentionHeldMinor: Number(held.minor),
    payableNowMinor: Number(payableNow(money(BigInt(i.totalMinor), i.currency), held).minor),
  };
};
const plain = (i: InvoiceRow) => ({
  id: i.id,
  kind: i.kind,
  status: i.status,
  number: i.number,
  projectId: i.projectId,
  contractId: i.contractId,
  contractNumber: i.contractNumber,
  milestone: i.milestoneIndex,
  label: i.label,
  currency: i.currency,
  totalMinor: i.totalMinor,
  issueDate: i.issueDate,
  dueDate: i.dueDate,
});

const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Invoices (PRD M10, Phase 4 S5). An invoice is raised for a milestone of a signed contract: a proforma to ask for
 * money, or the tax invoice. Its amounts are the milestone's share of the contract's value, shared out by
 * `packages/calc` so that the invoices of all milestones add up to the contract to the last minor unit; this
 * controller never adds, multiplies or rounds money itself. An invoice is reached through its project.
 * `invoices.write` raises, issues, cancels and removes. Every mutation is audited by the interceptor.
 */
@ApiTags("billing")
@Controller()
export class InvoicesController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(STORAGE) private readonly storage: ObjectStore,
  ) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? "",
      seesAllProjects: has("projects.read_all"),
      canWrite: has("invoices.write"),
    };
  }

  /** The project, if the caller can see it; otherwise "not found", as for the project itself. */
  private async project(tx: TenantTx, projectId: string, what = "Project"): Promise<void> {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw new NotFoundException({ code: "not_found", message: `${what} not found` });
  }

  private async contract(tx: TenantTx, id: string): Promise<ContractRow> {
    const [contract] = await findContracts(tx, { id });
    if (!contract) throw new NotFoundException({ code: "not_found", message: "Contract not found" });
    await this.project(tx, contract.projectId, "Contract");
    return contract;
  }

  private async invoice(tx: TenantTx, id: string): Promise<InvoiceRow> {
    const [invoice] = await findInvoices(tx, { id });
    if (!invoice) throw new NotFoundException({ code: "not_found", message: "Invoice not found" });
    await this.project(tx, invoice.projectId, "Invoice");
    return invoice;
  }

  /** What the caller may do to an invoice in its state. A tax invoice that was issued is taken back by a credit note. */
  private steps(invoice: InvoiceRow): (typeof STEPS)[number][] {
    if (!this.viewer().canWrite) return [];
    if (invoice.status === "draft") return ["issue", "delete"];
    if (invoice.status === "issued" && invoice.kind === "proforma") return ["cancel"];
    return [];
  }

  /** The text of a UPI payment request for an issued invoice in rupees, when the firm had a UPI ID that day. */
  private upiUri(invoice: InvoiceRow, details: InvoiceDetails, payableNowMinor: number): string | null {
    if (!details.upi || !invoice.number || invoice.currency !== "INR") return null;
    try {
      return upiPaymentUri({
        payeeAddress: details.upi.address,
        payeeName: details.upi.payeeName,
        // What is to be paid now: the invoice, less what is held back until handover.
        amount: money(BigInt(payableNowMinor), invoice.currency),
        reference: invoice.number,
      });
    } catch (err) {
      // Something the UPI text cannot carry (an amount of nothing): the invoice simply has no QR code.
      if (!(err instanceof InvoiceError)) throw err;
      return null;
    }
  }

  /** Which of these invoices' contracts have released their retention. */
  private async released(tx: TenantTx, invoices: readonly InvoiceRow[]): Promise<Set<string>> {
    const released = new Set<string>();
    for (const contractId of new Set(invoices.map((i) => i.contractId))) {
      const [contract] = await findContracts(tx, { id: contractId });
      if (contract?.retentionReleasedAt) released.add(contractId);
    }
    return released;
  }

  private async view(tx: TenantTx, invoice: InvoiceRow): Promise<InvoiceView> {
    const tenant = await tx.tenants.findUnique({
      where: { id: this.viewer().tenantId },
      select: { default_locale: true, region: true, timezone: true },
    });
    const people = [invoice.createdBy, invoice.issuedBy, invoice.cancelledBy].filter(
      (id): id is string => id !== null,
    );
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
    const details = invoiceDetailsSchema.safeParse(invoice.details);
    const summary = toSummary(invoice, await this.released(tx, [invoice]));
    const upiUri = details.success ? this.upiUri(invoice, details.data, summary.payableNowMinor) : null;
    return {
      ...summary,
      timezone: tenant?.timezone ?? "UTC",
      amounts: invoice.amounts,
      amountInWords: amountInWords(
        BigInt(invoice.totalMinor),
        invoice.currency,
        wordsSystemFor(tenant?.default_locale ?? "en", tenant?.region ?? ""),
      ),
      details: details.success ? details.data : null,
      notes: invoice.notes,
      upiUri,
      actions: this.steps(invoice),
      history: {
        createdAt: invoice.createdAt.toISOString(),
        createdBy: name(invoice.createdBy),
        issuedAt: invoice.issuedAt?.toISOString() ?? null,
        issuedBy: name(invoice.issuedBy),
        cancelledAt: invoice.cancelledAt?.toISOString() ?? null,
        cancelledBy: name(invoice.cancelledBy),
        cancelReason: invoice.cancelReason,
      },
    };
  }

  /**
   * What is due (PRD M10: ageing): the issued tax invoices of the projects the caller can see that are not paid in
   * full, oldest due date first, each with what is outstanding and how long it has been due, and the totals per
   * currency and age band. Every amount is `packages/calc`'s.
   */
  @RequirePermissions("invoices.read")
  @Get("invoices")
  @ApiZodResponse(200, dueList)
  async due(
    @Query(new ZodValidationPipe(dueQuery)) q: z.infer<typeof dueQuery>,
  ): Promise<z.infer<typeof dueList>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const tenant = await tx.tenants.findUnique({ where: { id: v.tenantId }, select: { timezone: true } });
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" }).format(
        new Date(),
      );
      const rows = await findInvoiceBalances(tx, {
        ...(v.seesAllProjects ? {} : { memberUserId: v.userId }),
        all: q.all === "true",
      });
      const items = rows.map((r) => {
        const of = (minor: number) => money(BigInt(minor), r.currency);
        const state = paymentState(
          subMoney(of(r.totalMinor), of(r.creditedMinor)),
          r.paidMinor > 0 ? [of(r.paidMinor)] : [],
        );
        const dueNow = payableNow(state.outstanding, of(r.retentionHeldMinor));
        // An invoice with nothing due now (paid, or only its retention left) is not overdue, whatever its date.
        const age =
          dueNow.minor > 0n ? ageing(r.dueDate, today) : { daysOverdue: 0, bucket: "not_due" as const };
        return {
          id: r.id,
          number: r.number,
          status: r.status,
          projectId: r.projectId,
          projectName: r.projectName,
          clientName: r.clientName,
          contractId: r.contractId,
          contractNumber: r.contractNumber,
          label: r.label,
          currency: r.currency,
          issueDate: r.issueDate,
          dueDate: r.dueDate,
          totalMinor: r.totalMinor,
          creditedMinor: r.creditedMinor,
          paidMinor: r.paidMinor,
          outstandingMinor: Number(state.outstanding.minor),
          dueNowMinor: Number(dueNow.minor),
          ...age,
        };
      });
      const totals = [];
      for (const currency of [...new Set(items.map((i) => i.currency))].sort()) {
        for (const bucket of AGEING_BUCKETS) {
          const inBand = items.filter(
            (i) => i.currency === currency && i.bucket === bucket && i.outstandingMinor > 0,
          );
          if (inBand.length === 0) continue;
          const sum = (pick: (i: (typeof items)[number]) => number): number =>
            Number(
              sumMoney(
                inBand.map((i) => money(BigInt(pick(i)), currency)),
                currency,
              ).minor,
            );
          totals.push({
            currency,
            bucket,
            count: inBand.length,
            outstandingMinor: sum((i) => i.outstandingMinor),
            dueNowMinor: sum((i) => i.dueNowMinor),
          });
        }
      }
      return { today, items, totals };
    });
  }

  @RequirePermissions("invoices.read")
  @Get("projects/:id/invoices")
  @ApiZodResponse(200, invoiceList)
  async ofProject(@Param("id", idParam) projectId: string): Promise<z.infer<typeof invoiceList>> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      const items = await findInvoices(tx, { projectId });
      const released = await this.released(tx, items);
      return { items: items.map((i) => toSummary(i, released)) };
    });
  }

  @RequirePermissions("invoices.read")
  @Get("contracts/:id/invoices")
  @ApiZodResponse(200, contractInvoiceList)
  async ofContract(@Param("id", idParam) contractId: string): Promise<z.infer<typeof contractInvoiceList>> {
    return this.tdb.run(async (tx) => {
      const contract = await this.contract(tx, contractId);
      const items = await findInvoices(tx, { contractId });
      const released = await this.released(tx, items);
      let milestones: z.infer<typeof contractInvoiceList>["milestones"];
      try {
        milestones = (await contractPlan(tx, contract)).lines.map((line) => ({
          index: line.index,
          label: line.label,
          percent: line.percent,
          amountMinor: Number(line.amounts.total.minor),
          open: line.open,
        }));
      } catch (err) {
        // More invoiced than the contract is worth should not happen (a change order that would cause it is
        // refused). If it ever does, the page still opens: the schedule's lines are listed with their invoices,
        // and nothing more is offered to invoice.
        if (!(err instanceof InvoiceError)) throw err;
        milestones = milestonesOf(contract).map((line, index) => ({
          index,
          label: line.label,
          percent: line.percent,
          amountMinor: 0,
          open: false,
        }));
      }
      return { items: items.map((i) => toSummary(i, released)), milestones };
    });
  }

  /** The engine's summary of these contracts (all in `currency`) and their issued invoices, as it is sent. */
  private money(
    currency: string,
    contracts: readonly ContractRow[],
    invoices: readonly InvoiceBalanceRow[],
  ): MoneyView {
    const of = (minor: number) => money(BigInt(minor), currency);
    const sum = moneySummary(
      sumMoney(
        contracts.map((c) => of(c.totalMinor)),
        currency,
      ),
      invoices.map((i) => ({
        total: subMoney(of(i.totalMinor), of(i.creditedMinor)),
        paid: of(i.paidMinor),
        held: of(i.retentionHeldMinor),
      })),
    );
    return {
      currency,
      contracts: contracts.length,
      valueMinor: Number(sum.value.minor),
      invoicedMinor: Number(sum.invoiced.minor),
      toInvoiceMinor: Number(sum.toInvoice.minor),
      receivedMinor: Number(sum.received.minor),
      outstandingMinor: Number(sum.outstanding.minor),
      heldMinor: Number(sum.held.minor),
      dueNowMinor: Number(sum.dueNow.minor),
    };
  }

  /**
   * A project's money at a glance: its signed contracts, per currency (there is normally one). A contract that
   * is not signed yet, or was cancelled, is worth nothing here. Every figure is `packages/calc`'s.
   */
  @RequirePermissions("invoices.read")
  @Get("projects/:id/money")
  @ApiZodResponse(200, moneyList)
  async moneyOfProject(@Param("id", idParam) projectId: string): Promise<z.infer<typeof moneyList>> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      const contracts = (await findContracts(tx, { projectId })).filter((c) => c.status === "signed");
      const invoices = await findInvoiceBalances(tx, { projectId, all: true });
      return {
        items: [...new Set(contracts.map((c) => c.currency))].sort().map((currency) => {
          const mine = contracts.filter((c) => c.currency === currency);
          const ids = new Set(mine.map((c) => c.id));
          return this.money(
            currency,
            mine,
            invoices.filter((i) => ids.has(i.contractId)),
          );
        }),
      };
    });
  }

  /** A contract's money at a glance. Every figure is `packages/calc`'s. */
  @RequirePermissions("invoices.read")
  @Get("contracts/:id/money")
  @ApiZodResponse(200, moneyView)
  async moneyOfContract(@Param("id", idParam) contractId: string): Promise<MoneyView> {
    return this.tdb.run(async (tx) => {
      const contract = await this.contract(tx, contractId);
      const invoices = await findInvoiceBalances(tx, { contractId, all: true });
      return this.money(contract.currency, [contract], invoices);
    });
  }

  /**
   * Raises an invoice in draft for a milestone of a signed contract. Its amounts are that milestone's share of the
   * contract's value: every taxable amount and every tax shared out over all the milestones together, so that
   * their invoices add up to the contract. A contract without a payment schedule is invoiced in one.
   */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "invoice" })
  @Post("contracts/:id/invoices")
  @ApiZodBody(createInvoiceSchema)
  @ApiZodResponse(201, invoiceView, "Created")
  async create(
    @Param("id", idParam) contractId: string,
    @ZodBody(createInvoiceSchema) body: z.infer<typeof createInvoiceSchema>,
  ): Promise<InvoiceView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.contract(tx, contractId);
      // One at a time with a change order being signed: the line's amount is worked out from the contract's value,
      // so the contract is read only once it is held.
      await lockContract(tx, contractId);
      const contract = await this.contract(tx, contractId);
      if (contract.status !== "signed") {
        throw new ConflictException({
          code: "contract_not_signed",
          message: "An invoice is raised for a contract that is signed",
        });
      }
      const plan = await contractPlan(tx, contract);
      const line = plan.lines.find((l) => l.index === body.milestone);
      if (!line) {
        throw new BadRequestException({
          code: "no_such_milestone",
          message: "The contract's payment schedule has no such line",
        });
      }
      if (body.kind === "tax_invoice" && !line.open) {
        throw new ConflictException({
          code: "invoice_exists",
          message: "This milestone already has such an invoice",
        });
      }
      if (line.amounts.total.minor <= 0n) {
        throw new ConflictException({
          code: "nothing_to_invoice",
          message: "Nothing is left to invoice on this line",
        });
      }
      // What the contract holds back until handover, shared so that the shares add up: over the whole schedule
      // while all is as planned, over the lines that are still to be invoiced once the value has changed.
      const basis = plan.asPlanned
        ? splitValue(toAmounts(contract.value, contract.currency), plan.parts).map((part) => ({
            id: part.id,
            total: part.total,
          }))
        : plan.lines
            .filter((l) => l.open || l.index === line.index)
            .map((l) => ({ id: String(l.index), total: l.amounts.total }));
      const retained = retentionOn(basis, contract.retentionPercent).find(
        (part) => part.id === String(line.index),
      );
      const made = await createInvoice(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        projectId: contract.projectId,
        contractId,
        kind: body.kind,
        milestoneIndex: body.milestone,
        label: line.label,
        currency: contract.currency,
        amounts: storedAmounts(line.amounts),
        retentionMinor: Number(retained?.retained.minor ?? 0n),
      });
      if (!made) {
        throw new ConflictException({
          code: "invoice_exists",
          message: "This milestone already has such an invoice",
        });
      }
      return this.view(tx, await this.invoice(tx, made.id));
    });
  }

  @RequirePermissions("invoices.read")
  @Get("invoices/:id")
  @ApiZodResponse(200, invoiceView)
  async get(@Param("id", idParam) id: string): Promise<InvoiceView> {
    return this.tdb.run(async (tx) => this.view(tx, await this.invoice(tx, id)));
  }

  /**
   * Issues a draft. It gets the next number of its series in the financial year its date falls in, its due date,
   * and what the document says about the firm, the client and how to pay, as these stand today. From here on the
   * invoice does not change.
   */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "invoice" })
  @Post("invoices/:id/issue")
  @HttpCode(200)
  @ApiZodBody(issueInvoiceSchema)
  @ApiZodResponse(200, invoiceView)
  async issue(
    @Param("id", idParam) id: string,
    @ZodBody(issueInvoiceSchema) body: z.infer<typeof issueInvoiceSchema>,
  ): Promise<InvoiceView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const invoice = await this.invoice(tx, id);
      const wrongState = (): ConflictException =>
        new ConflictException({
          code: "invoice_wrong_state",
          message: "Only an invoice that is still a draft can be issued",
        });
      if (invoice.status !== "draft") throw wrongState();
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { name: true, region: true, timezone: true },
      });
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" }).format(
        new Date(),
      );
      const settings = await readBillingSettings(tx);
      const issueDate = body.issueDate ?? today;
      if (issueDate > today) {
        throw new ConflictException({
          code: "issue_in_future",
          message: "An invoice cannot be dated on a day to come",
        });
      }
      const dueDate = body.dueDate ?? addDays(issueDate, settings.dueDays);
      if (dueDate < issueDate) {
        throw new ConflictException({
          code: "due_before_issue",
          message: "An invoice cannot fall due before it is issued",
        });
      }
      const [contract] = await findContracts(tx, { id: invoice.contractId });
      const [project] = await findProjects(tx, { id: invoice.projectId });
      if (!contract || !project)
        throw new NotFoundException({ code: "not_found", message: "Invoice not found" });
      // Where the supply is made is what the quote was taxed for.
      const version = await getQuoteVersion(tx, {
        quoteId: contract.quoteId,
        versionNo: contract.quoteVersionNo,
      });
      const tax = version?.tax ?? {};
      const place = [tax.placeOfSupply, tax.supplierState].find(
        (state): state is string => typeof state === "string" && state !== "",
      );
      const p = project.property;
      const town = [p?.locality, p?.city].filter((part): part is string => !!part).join(", ");
      const { letterhead } = await readLetterhead(tx);
      const details: InvoiceDetails = {
        seller: { name: tenant?.name ?? "", address: letterhead.address, taxNumber: settings.taxNumber },
        buyer: {
          name: project.client.name,
          lines: [
            p?.addressLine1,
            p?.addressLine2,
            [town, p?.postalCode].filter((part): part is string => !!part).join(" "),
          ].filter((line): line is string => !!line),
          taxNumber: body.buyerTaxNumber ?? null,
        },
        placeOfSupply: place ?? null,
        serviceCode: settings.serviceCode,
        contractNumber: contract.number,
        quoteNumber: contract.quoteNumber,
        upi: settings.upi,
        bank: settings.bank,
      };
      const period = financialYearOf(issueDate, financialYearStart(settings, tenant?.region ?? ""));
      const prefix = settings.prefixes[invoice.kind];
      try {
        // Checked before a number is taken, so that a prefix that is too long uses none up.
        formatDocumentNumber(prefix, period, 9999);
      } catch {
        throw new ConflictException({
          code: "number_too_long",
          message:
            "The document number would be longer than 16 characters: shorten the prefix in the billing settings",
        });
      }
      const issued = await issueInvoice(tx, {
        tenantId: v.tenantId,
        id,
        userId: v.userId || null,
        period,
        number: (sequence) => formatDocumentNumber(prefix, period, sequence),
        issueDate,
        dueDate,
        details,
        notes: body.notes === undefined || body.notes === "" ? null : body.notes,
      });
      if (!issued) throw wrongState();
      return this.view(tx, await this.invoice(tx, id));
    });
  }

  /**
   * Cancels a proforma that was issued, with the reason; its number stays used, and the milestone can get another.
   * A tax invoice that was issued is not cancelled: it is taken back with a credit note.
   */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "invoice" })
  @Post("invoices/:id/cancel")
  @HttpCode(200)
  @ApiZodBody(cancelInvoiceSchema)
  @ApiZodResponse(200, invoiceView)
  async cancel(
    @Param("id", idParam) id: string,
    @ZodBody(cancelInvoiceSchema) body: z.infer<typeof cancelInvoiceSchema>,
  ): Promise<InvoiceView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const invoice = await this.invoice(tx, id);
      if (invoice.kind === "tax_invoice" && invoice.status !== "draft") {
        throw new ConflictException({
          code: "needs_credit_note",
          message: "A tax invoice that was issued is taken back with a credit note",
        });
      }
      const cancelled =
        invoice.kind === "proforma" &&
        (await cancelInvoice(tx, { id, from: ["issued"], userId: v.userId || null, reason: body.reason }));
      if (!cancelled) {
        throw new ConflictException({
          code: "invoice_wrong_state",
          message: "Only a proforma that was issued can be cancelled; a draft is removed",
        });
      }
      return this.view(tx, await this.invoice(tx, id));
    });
  }

  /** Removes an invoice that was never issued. It has no number, so nothing is missing afterwards. */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "invoice" })
  @Delete("invoices/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.invoice(tx, id);
      if (!(await deleteInvoice(tx, id))) {
        throw new ConflictException({
          code: "invoice_wrong_state",
          message: "Only an invoice that is still a draft can be removed",
        });
      }
      return { id };
    });
  }

  private documentView(invoice: InvoiceRow, document: DocumentRow): DocumentView {
    return {
      id: document.id,
      status: document.status,
      locale: document.locale as Locale,
      fileName: pdfFileName(invoice.number, document.locale),
      bytes: document.bytes,
      pages: document.pages,
      sha256: document.sha256,
    };
  }

  /** The document of this invoice with this id, if the caller can see the invoice. */
  private async document(
    tx: TenantTx,
    id: string,
    documentId: string,
  ): Promise<{ invoice: InvoiceRow; document: DocumentRow }> {
    const invoice = await this.invoice(tx, id);
    const document = await getDocument(tx, documentId);
    if (document?.kind !== "invoice" || document.entityId !== id)
      throw new NotFoundException({ code: "not_found", message: "Document not found" });
    return { invoice, document };
  }

  /**
   * Asks for an issued invoice as a PDF, in a language. The worker prints it; this answers at once with where it
   * stands. What the PDF says is what was fixed when the invoice was issued, on the workspace's letterhead as it
   * is today; in rupees with a UPI ID it carries the QR code of the payment request.
   */
  @RequirePermissions("invoices.read")
  @AuditEntity({ type: "invoice_document" })
  @Post("invoices/:id/pdf")
  @HttpCode(202)
  @ApiZodBody(pdfRequest)
  @ApiZodResponse(202, documentView, "Accepted")
  async requestPdf(
    @Param("id", idParam) id: string,
    @ZodBody(pdfRequest) body: z.infer<typeof pdfRequest>,
  ): Promise<DocumentView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const invoice = await this.invoice(tx, id);
      const details = invoiceDetailsSchema.safeParse(invoice.details);
      if (invoice.status === "draft" || !details.success || !invoice.number || !invoice.issueDate) {
        throw new ConflictException({
          code: "invoice_not_issued",
          message: "An invoice is printed once it is issued",
        });
      }
      if (invoice.status === "cancelled") {
        throw new ConflictException({
          code: "invoice_cancelled",
          message: "A cancelled invoice is not printed",
        });
      }
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { default_locale: true, region: true },
      });
      const locale = body.locale ?? LOCALES.find((l) => l === tenant?.default_locale) ?? "en";
      const { letterhead, logo } = await readLetterhead(tx);
      const d = details.data;
      const { retentionHeldMinor, payableNowMinor } = toSummary(invoice, await this.released(tx, [invoice]));
      const uri = this.upiUri(invoice, d, payableNowMinor);
      const document: InvoiceDocumentInput = {
        locale,
        letterhead: { name: d.seller.name, logo: null, ...letterhead },
        kind: invoice.kind,
        number: invoice.number,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        currency: invoice.currency,
        seller: { taxNumber: d.seller.taxNumber },
        buyer: d.buyer,
        placeOfSupply: d.placeOfSupply,
        contractNumber: d.contractNumber,
        label: invoice.label,
        serviceCode: d.serviceCode,
        amounts: {
          groups: invoice.amounts.groups,
          taxableMinor: invoice.amounts.taxableMinor,
          roundingMinor: invoice.amounts.roundingMinor,
          totalMinor: invoice.amounts.totalMinor,
        },
        amountInWords: amountInWords(
          BigInt(invoice.totalMinor),
          invoice.currency,
          wordsSystemFor(locale, tenant?.region ?? ""),
        ),
        upi: uri && d.upi ? { uri, address: d.upi.address } : null,
        bank: d.bank,
        notes: invoice.notes,
        retention: retentionHeldMinor > 0 ? { heldMinor: retentionHeldMinor, payableNowMinor } : null,
      };
      const input = {
        document,
        logo: logo ? { key: logo.key, sha256: logo.sha256, contentType: logo.contentType } : null,
      };
      const { document: row, queued } = await requestDocument(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        kind: "invoice",
        entityId: id,
        locale,
        input: input,
        inputHash: hashStable(input),
      });
      if (queued) {
        try {
          // Inside the transaction: if the queue cannot take the job, nothing was asked for and it can be tried again.
          await this.queue.enqueue("document-pdf", { tenantId: v.tenantId, documentId: row.id });
        } catch {
          throw new ServiceUnavailableException({
            code: "queue_unavailable",
            message: "The PDF could not be started right now. Please try again in a moment.",
          });
        }
      }
      return this.documentView(invoice, row);
    });
  }

  @RequirePermissions("invoices.read")
  @Get("invoices/:id/pdf/:documentId")
  @ApiZodResponse(200, documentView)
  async pdfState(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<DocumentView> {
    return this.tdb.run(async (tx) => {
      const { invoice, document } = await this.document(tx, id, documentId);
      return this.documentView(invoice, document);
    });
  }

  /** The PDF itself, checked against the checksum that was recorded when it was stored. */
  @RequirePermissions("invoices.read")
  @Get("invoices/:id/pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async pdfFile(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { invoice, document } = await this.tdb.run((tx) => this.document(tx, id, documentId));
    if (document.status !== "ready" || !document.objectKey) {
      throw new ConflictException({ code: "not_ready", message: "The PDF is not ready yet" });
    }
    const file = await this.storage.get(document.objectKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The PDF cannot be read right now. Please try again in a moment.",
      });
    });
    const intact = file && createHash("sha256").update(file.body).digest("hex") === document.sha256;
    if (!file || !intact) {
      // The file is gone or is not what was stored: forget the document, so that asking again prints it afresh.
      const stale = await this.tdb.run((tx) =>
        deleteDocuments(tx, { kind: "invoice", entityId: id, id: document.id }),
      );
      await Promise.all(stale.map((key) => this.storage.delete(key).catch(() => undefined)));
      throw new NotFoundException({ code: "file_missing", message: "The PDF has to be made again" });
    }
    // Set only on success so that error responses keep the JSON content type of the common error shape.
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${this.documentView(invoice, document).fileName}"`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }
}
