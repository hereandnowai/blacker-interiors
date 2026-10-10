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
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { InvoiceError, money, splitValue, upiPaymentUri } from "@designos/calc";
import {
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
  deleteInvoice,
  findContracts,
  findInvoices,
  findProjects,
  getQuoteVersion,
  issueInvoice,
  type ContractRow,
  type InvoiceRow,
  type TenantTx,
} from "@designos/db";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { storedAmounts, toAmounts } from "./amounts.js";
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
  issueDate: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
});
const invoiceList = z.object({ items: z.array(invoiceSummary) });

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

const toSummary = (i: InvoiceRow): z.infer<typeof invoiceSummary> => ({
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
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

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
    let upiUri: string | null = null;
    if (details.success && details.data.upi && invoice.number && invoice.currency === "INR") {
      try {
        upiUri = upiPaymentUri({
          payeeAddress: details.data.upi.address,
          payeeName: details.data.upi.payeeName,
          amount: money(BigInt(invoice.totalMinor), invoice.currency),
          reference: invoice.number,
        });
      } catch (err) {
        // Something the UPI text cannot carry (an amount of nothing): the invoice simply has no QR code.
        if (!(err instanceof InvoiceError)) throw err;
      }
    }
    return {
      ...toSummary(invoice),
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

  @RequirePermissions("invoices.read")
  @Get("projects/:id/invoices")
  @ApiZodResponse(200, invoiceList)
  async ofProject(@Param("id", idParam) projectId: string): Promise<z.infer<typeof invoiceList>> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      return { items: (await findInvoices(tx, { projectId })).map(toSummary) };
    });
  }

  @RequirePermissions("invoices.read")
  @Get("contracts/:id/invoices")
  @ApiZodResponse(200, invoiceList)
  async ofContract(@Param("id", idParam) contractId: string): Promise<z.infer<typeof invoiceList>> {
    return this.tdb.run(async (tx) => {
      await this.contract(tx, contractId);
      return { items: (await findInvoices(tx, { contractId })).map(toSummary) };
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
      const contract = await this.contract(tx, contractId);
      if (contract.status !== "signed") {
        throw new ConflictException({
          code: "contract_not_signed",
          message: "An invoice is raised for a contract that is signed",
        });
      }
      const milestones =
        contract.schedule.length > 0
          ? contract.schedule.map((m) => ({ label: m.label, percent: m.percent }))
          : [{ label: contract.title ?? contract.number, percent: "100" }];
      const milestone = milestones[body.milestone];
      if (!milestone) {
        throw new BadRequestException({
          code: "no_such_milestone",
          message: "The contract's payment schedule has no such line",
        });
      }
      const shares = splitValue(
        toAmounts(contract.value, contract.currency),
        milestones.map((m, i) => ({ id: String(i), weight: m.percent })),
      );
      const share = shares[body.milestone];
      if (!share) throw new Error("The milestone's share was not worked out");
      const made = await createInvoice(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        projectId: contract.projectId,
        contractId,
        kind: body.kind,
        milestoneIndex: body.milestone,
        label: milestone.label,
        currency: contract.currency,
        amounts: storedAmounts(share),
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
}
