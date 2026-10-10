import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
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
  creditFor,
  currencyExponent,
  InvoiceError,
  money,
  moneyFromDecimal,
  payableNow,
} from "@designos/calc";
import {
  ATTACHMENTS_MAX,
  contractValueSchema,
  createCreditNoteSchema,
  financialYearOf,
  formatDocumentNumber,
  INVOICE_STATUSES,
  invoiceDetailsSchema,
  PAYMENT_METHODS,
  recordPaymentSchema,
  safeFileName,
  sniffUploadType,
  UPLOAD_TYPES,
  voidPaymentSchema,
} from "@designos/config";
import {
  addAttachment,
  attachmentKey,
  createCreditNote,
  deleteAttachment,
  findAttachments,
  findContracts,
  findCreditNotes,
  findInvoices,
  findPayments,
  findProjects,
  getCreditNote,
  lockInvoice,
  recordPayment,
  voidPayment,
  type AttachmentRow,
  type CreditNoteRow,
  type InvoiceRow,
  type PaymentRow,
  type TenantTx,
} from "@designos/db";
import { LOCALES, type Locale } from "@designos/i18n/locales";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import type { ObjectStore } from "@designos/integrations-storage";
import type { InvoiceDocumentInput, ReceiptDocumentInput } from "@designos/pdf-templates";
import { createHash, randomUUID } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import {
  printedFileName,
  PrintedDocuments,
  printedView,
  printRequest,
  type PrintedView,
} from "../common/printed-documents.js";
import { ZodValidationPipe } from "../common/zod.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { STORAGE } from "../tokens.js";
import { storedAmounts } from "./amounts.js";
import { financialYearStart, readBillingSettings } from "./billing-settings.controller.js";
import { balanceOf } from "./invoice-balance.js";

const idParam = new ZodValidationPipe(z.uuid());

const paymentView = z.object({
  id: z.uuid(),
  invoiceId: z.uuid(),
  receiptNumber: z.string(),
  amountMinor: z.number().int(),
  currency: z.string().length(3),
  method: z.enum(PAYMENT_METHODS),
  /** What the bank or the payer's app called it: how a line of a statement is matched. */
  reference: z.string().nullable(),
  paidOn: z.iso.date(),
  notes: z.string().nullable(),
  recordedAt: z.iso.datetime(),
  recordedBy: z.string().nullable(),
  /** Set when the payment was recorded by mistake and taken back; it then counts for nothing. */
  voided: z.object({ at: z.iso.datetime(), by: z.string().nullable(), reason: z.string() }).nullable(),
  /** The proof that was attached: a screenshot, a bank advice. */
  proofs: z.array(
    z.object({
      id: z.uuid(),
      fileName: z.string(),
      contentType: z.enum(UPLOAD_TYPES),
      bytes: z.number().int(),
      uploadedAt: z.iso.datetime(),
    }),
  ),
});
const paymentsView = z.object({
  invoiceId: z.uuid(),
  status: z.enum(INVOICE_STATUSES),
  currency: z.string().length(3),
  totalMinor: z.number().int(),
  /** What credit notes took back; what has arrived (voided payments left out); and what is still to come. */
  creditedMinor: z.number().int(),
  paidMinor: z.number().int(),
  outstandingMinor: z.number().int(),
  /**
   * What is held back until handover while the contract's retention is held, and what of the outstanding amount
   * is to be paid now. Without a retention, or once it is released, everything outstanding is due now.
   */
  retentionHeldMinor: z.number().int(),
  dueNowMinor: z.number().int(),
  /** True when the caller may record money for this invoice now, and when they may issue a credit note for it. */
  canRecord: z.boolean(),
  canCredit: z.boolean(),
  items: z.array(paymentView),
  /** The credit notes issued for the invoice, oldest first. Their amounts are negative. */
  credits: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      amounts: contractValueSchema,
      totalMinor: z.number().int(),
      reason: z.string(),
      issueDate: z.iso.date(),
      issuedBy: z.string().nullable(),
    }),
  ),
});
type PaymentsView = z.infer<typeof paymentsView>;

const referenceQuery = z.object({ reference: z.string().trim().min(1).max(100) });
const matches = z.object({
  /** Each with its invoice's number and project; the proofs are read on the invoice itself. */
  items: z.array(paymentView.extend({ invoiceNumber: z.string().nullable(), projectId: z.uuid() })),
});

/**
 * Payments and credit notes (PRD M10: manual "mark as paid" with proof, reconciliation by reference number, credit
 * notes; Phase 4 S6). Money is recorded against an issued tax invoice, in part or in full, never more than the
 * invoice is still for; each payment gets a receipt number. A credit note takes an invoice back, whole or in part. How the invoice stands is worked out by `packages/calc` while the invoice is held locked. A
 * payment recorded by mistake is voided with a reason. `invoices.write` records and voids; `invoices.read` reads.
 * Every mutation is audited by the interceptor.
 */
@ApiTags("billing")
@Controller()
export class PaymentsController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(STORAGE) private readonly storage: ObjectStore,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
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

  /** Whether the caller can see a project. */
  private async sees(tx: TenantTx, projectId: string): Promise<boolean> {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects ? {} : { memberUserId: v.userId }),
    });
    return project !== undefined;
  }

  private async invoice(tx: TenantTx, id: string): Promise<InvoiceRow> {
    const [invoice] = await findInvoices(tx, { id });
    if (!invoice || !(await this.sees(tx, invoice.projectId)))
      throw new NotFoundException({ code: "not_found", message: "Invoice not found" });
    return invoice;
  }

  private async payment(tx: TenantTx, id: string): Promise<{ payment: PaymentRow; invoice: InvoiceRow }> {
    const [payment] = await findPayments(tx, { id });
    if (!payment || !(await this.sees(tx, payment.projectId)))
      throw new NotFoundException({ code: "not_found", message: "Payment not found" });
    return { payment, invoice: await this.invoice(tx, payment.invoiceId) };
  }

  private async names(tx: TenantTx, ids: (string | null)[]): Promise<(id: string | null) => string | null> {
    const people = ids.filter((id): id is string => id !== null);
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
    return (id) => (id === null ? null : (names.get(id) ?? null));
  }

  private one(p: PaymentRow, name: (id: string | null) => string | null, proofs: AttachmentRow[]) {
    return {
      id: p.id,
      invoiceId: p.invoiceId,
      receiptNumber: p.receiptNumber,
      amountMinor: p.amountMinor,
      currency: p.currency,
      method: p.method,
      reference: p.reference,
      paidOn: p.paidOn,
      notes: p.notes,
      recordedAt: p.createdAt.toISOString(),
      recordedBy: name(p.createdBy),
      voided: p.voidedAt
        ? { at: p.voidedAt.toISOString(), by: name(p.voidedBy), reason: p.voidReason ?? "" }
        : null,
      proofs: proofs.map((f) => ({
        id: f.id,
        fileName: f.fileName,
        contentType: f.contentType,
        bytes: f.bytes,
        uploadedAt: f.createdAt.toISOString(),
      })),
    };
  }

  private async view(tx: TenantTx, invoice: InvoiceRow): Promise<PaymentsView> {
    const payments = await findPayments(tx, { invoiceId: invoice.id });
    const credits = await findCreditNotes(tx, invoice.id);
    const name = await this.names(tx, [
      ...payments.flatMap((p) => [p.createdBy, p.voidedBy]),
      ...credits.map((c) => c.createdBy),
    ]);
    const state = balanceOf(invoice, credits, payments);
    const [contract] = await findContracts(tx, { id: invoice.contractId });
    const held = money(BigInt(contract?.retentionReleasedAt ? 0 : invoice.retentionMinor), invoice.currency);
    const open =
      this.viewer().canWrite &&
      invoice.kind === "tax_invoice" &&
      (invoice.status === "issued" || invoice.status === "part_paid");
    const items = [];
    for (const p of payments)
      items.push(this.one(p, name, await findAttachments(tx, { kind: "payment_proof", entityId: p.id })));
    return {
      invoiceId: invoice.id,
      status: invoice.status,
      currency: invoice.currency,
      totalMinor: invoice.totalMinor,
      creditedMinor: Number(state.credited.minor),
      paidMinor: Number(state.paid.minor),
      outstandingMinor: Number(state.outstanding.minor),
      retentionHeldMinor: Number(held.minor),
      dueNowMinor: Number(payableNow(state.outstanding, held).minor),
      canRecord: open,
      canCredit: open,
      items,
      credits: credits.map((c) => ({
        id: c.id,
        number: c.number,
        amounts: c.amounts,
        totalMinor: c.totalMinor,
        reason: c.reason,
        issueDate: c.issueDate,
        issuedBy: name(c.createdBy),
      })),
    };
  }

  @RequirePermissions("invoices.read")
  @Get("invoices/:id/payments")
  @ApiZodResponse(200, paymentsView)
  async list(@Param("id", idParam) id: string): Promise<PaymentsView> {
    return this.tdb.run(async (tx) => this.view(tx, await this.invoice(tx, id)));
  }

  /** Payments that carry a reference, among the projects the caller can see: how a bank statement is matched. */
  @RequirePermissions("invoices.read")
  @Get("payments")
  @ApiZodResponse(200, matches)
  async byReference(
    @Query(new ZodValidationPipe(referenceQuery)) q: z.infer<typeof referenceQuery>,
  ): Promise<z.infer<typeof matches>> {
    return this.tdb.run(async (tx) => {
      const found = await findPayments(tx, { reference: q.reference });
      const name = await this.names(
        tx,
        found.flatMap((p) => [p.createdBy, p.voidedBy]),
      );
      const items = [];
      for (const p of found) {
        if (!(await this.sees(tx, p.projectId))) continue;
        const [invoice] = await findInvoices(tx, { id: p.invoiceId });
        items.push({
          ...this.one(p, name, []),
          invoiceNumber: invoice?.number ?? null,
          projectId: p.projectId,
        });
      }
      return { items };
    });
  }

  /**
   * Records money that arrived for an issued tax invoice: all of it or a part, never more than is outstanding. The
   * payment gets the next receipt number. A reference that another payment already carries is taken only when the
   * person says they mean it (`sameReference`), since it is usually the same money typed twice.
   */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "payment", captureResult: true })
  @Post("invoices/:id/payments")
  @ApiZodBody(recordPaymentSchema)
  @ApiZodResponse(201, paymentsView, "Created")
  async record(
    @Param("id", idParam) id: string,
    @ZodBody(recordPaymentSchema) body: z.infer<typeof recordPaymentSchema>,
  ): Promise<PaymentsView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const invoice = await this.invoice(tx, id);
      if (invoice.kind !== "tax_invoice") {
        throw new ConflictException({
          code: "not_a_tax_invoice",
          message: "Money is recorded against the tax invoice, not against a proforma",
        });
      }
      const locked = await lockInvoice(tx, id);
      if (locked?.status !== "issued" && locked?.status !== "part_paid") {
        throw new ConflictException({
          code: "invoice_wrong_state",
          message: "Money is recorded for an invoice that is issued and not yet paid in full",
        });
      }
      const decimals = body.amount.includes(".") ? (body.amount.split(".")[1]?.length ?? 0) : 0;
      if (decimals > currencyExponent(invoice.currency)) {
        throw new BadRequestException({
          code: "too_many_decimals",
          message: `${invoice.currency} has ${String(currencyExponent(invoice.currency))} decimals`,
        });
      }
      const amount = moneyFromDecimal(body.amount, invoice.currency);
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { region: true, timezone: true },
      });
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" }).format(
        new Date(),
      );
      if (body.paidOn > today) {
        throw new ConflictException({
          code: "paid_in_future",
          message: "Money cannot have arrived on a day to come",
        });
      }
      let state;
      try {
        state = balanceOf(invoice, await findCreditNotes(tx, id), [
          ...(await findPayments(tx, { invoiceId: id })),
          { amountMinor: Number(amount.minor), currency: amount.currency, voidedAt: null },
        ]);
      } catch (err) {
        if (!(err instanceof InvoiceError)) throw err;
        throw new ConflictException({
          code: err.code === "over_paid" && amount.minor > 0n ? "over_paid" : "amount_invalid",
          message:
            amount.minor > 0n
              ? "That is more than is outstanding on this invoice"
              : "A payment is for more than nothing",
        });
      }
      const reference = body.reference ?? null;
      if (reference && !body.sameReference) {
        const same = (await findPayments(tx, { reference })).filter((p) => !p.voidedAt);
        if (same.length > 0) {
          throw new ConflictException({
            code: "reference_used",
            message: `Receipt ${same[0]?.receiptNumber ?? ""} already carries this reference`,
          });
        }
      }
      const settings = await readBillingSettings(tx);
      // A receipt is numbered in the financial year in which it is written.
      const period = financialYearOf(today, financialYearStart(settings, tenant?.region ?? ""));
      await recordPayment(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        projectId: invoice.projectId,
        invoiceId: id,
        amountMinor: Number(amount.minor),
        currency: invoice.currency,
        method: body.method,
        reference,
        paidOn: body.paidOn,
        notes: body.notes === undefined || body.notes === "" ? null : body.notes,
        period,
        receiptNumber: (sequence) => formatDocumentNumber(settings.prefixes.receipt, period, sequence),
        invoiceStatus: state.status === "paid" ? "paid" : "part_paid",
      });
      return this.view(tx, await this.invoice(tx, id));
    });
  }

  /** Takes back a payment that was recorded by mistake, with the reason. Its receipt number stays used. */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "payment", captureResult: true })
  @Post("payments/:id/void")
  @HttpCode(200)
  @ApiZodBody(voidPaymentSchema)
  @ApiZodResponse(200, paymentsView)
  async void(
    @Param("id", idParam) id: string,
    @ZodBody(voidPaymentSchema) body: z.infer<typeof voidPaymentSchema>,
  ): Promise<PaymentsView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const { payment, invoice } = await this.payment(tx, id);
      await lockInvoice(tx, invoice.id);
      const rest = (await findPayments(tx, { invoiceId: invoice.id })).filter((p) => p.id !== payment.id);
      const state = balanceOf(invoice, await findCreditNotes(tx, invoice.id), rest);
      const voided = await voidPayment(tx, {
        id,
        userId: v.userId || null,
        reason: body.reason,
        invoiceStatus: state.status === "issued" ? "issued" : "part_paid",
      });
      if (!voided) {
        throw new ConflictException({
          code: "payment_voided",
          message: "This payment was already taken back",
        });
      }
      return this.view(tx, await this.invoice(tx, invoice.id));
    });
  }

  /**
   * Issues a credit note for an issued tax invoice: for everything that is still open, or for a part of it, with
   * the same split between taxable amount and taxes as the invoice has. It gets the next number of its series and
   * is never changed afterwards. An invoice that is credited in full makes room for another for its milestone.
   * What has been paid is not credited: such a payment is taken back first (P4-Q19).
   */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "credit_note", captureResult: true })
  @Post("invoices/:id/credit-notes")
  @ApiZodBody(createCreditNoteSchema)
  @ApiZodResponse(201, paymentsView, "Created")
  async credit(
    @Param("id", idParam) id: string,
    @ZodBody(createCreditNoteSchema) body: z.infer<typeof createCreditNoteSchema>,
  ): Promise<PaymentsView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const invoice = await this.invoice(tx, id);
      if (invoice.kind !== "tax_invoice") {
        throw new ConflictException({
          code: "not_a_tax_invoice",
          message: "A credit note is for a tax invoice; a proforma is cancelled",
        });
      }
      const locked = await lockInvoice(tx, id);
      if (locked?.status !== "issued" && locked?.status !== "part_paid") {
        throw new ConflictException({
          code: locked?.status === "paid" ? "invoice_paid" : "invoice_wrong_state",
          message:
            locked?.status === "paid"
              ? "This invoice is paid: take the payment back before crediting it"
              : "A credit note is for an invoice that is issued",
        });
      }
      const credits = await findCreditNotes(tx, id);
      const payments = await findPayments(tx, { invoiceId: id });
      const before = balanceOf(invoice, credits, payments);
      let amount = before.outstanding;
      if (body.amount !== undefined) {
        const decimals = body.amount.includes(".") ? (body.amount.split(".")[1]?.length ?? 0) : 0;
        if (decimals > currencyExponent(invoice.currency)) {
          throw new BadRequestException({
            code: "too_many_decimals",
            message: `${invoice.currency} has ${String(currencyExponent(invoice.currency))} decimals`,
          });
        }
        amount = moneyFromDecimal(body.amount, invoice.currency);
      }
      const tooLarge = (): ConflictException =>
        new ConflictException({
          code: "credit_too_large",
          message: "A credit note is for more than nothing and at most what is still open on the invoice",
        });
      if (amount.minor <= 0n || amount.minor > before.outstanding.minor) throw tooLarge();
      let credit;
      try {
        // Everything the invoice is still for is taken back as it stands, its rounding with it.
        credit = creditFor(before.net, amount.minor === before.net.total.minor ? undefined : amount);
      } catch (err) {
        if (!(err instanceof InvoiceError)) throw err;
        throw tooLarge();
      }
      const kept = storedAmounts(credit);
      const after = balanceOf(invoice, [...credits, { amounts: kept }], payments);
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { region: true, timezone: true },
      });
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" }).format(
        new Date(),
      );
      const settings = await readBillingSettings(tx);
      const period = financialYearOf(today, financialYearStart(settings, tenant?.region ?? ""));
      await createCreditNote(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        projectId: invoice.projectId,
        invoiceId: id,
        currency: invoice.currency,
        amounts: kept,
        reason: body.reason,
        issueDate: today,
        period,
        number: (sequence) => formatDocumentNumber(settings.prefixes.credit_note, period, sequence),
        invoiceStatus: after.status,
      });
      return this.view(tx, await this.invoice(tx, id));
    });
  }

  /**
   * Attaches the proof of a payment: a screenshot of the transfer or a bank advice, as a PDF, a JPEG or a PNG. The
   * file is the body of the request; its name comes in the `X-File-Name` header (percent-encoded). What it is, is
   * read from its first bytes.
   */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "payment_proof", captureResult: true })
  @Post("payments/:id/proofs")
  @ApiZodResponse(201, paymentsView, "Created")
  async attach(
    @Param("id", idParam) id: string,
    @Body() body: unknown,
    @Headers("x-file-name") rawName: string | undefined,
  ): Promise<PaymentsView> {
    const v = this.viewer();
    if (!Buffer.isBuffer(body) || body.length === 0)
      throw new BadRequestException({
        code: "file_missing",
        message: "Send the file as the body of the request",
      });
    const type = sniffUploadType(body);
    if (!type)
      throw new BadRequestException({ code: "file_kind", message: "The file is not a PDF, a JPEG or a PNG" });
    let typed = "";
    try {
      typed = decodeURIComponent(rawName ?? "");
    } catch {
      typed = "";
    }
    const fileId = randomUUID();
    const key = attachmentKey(v.tenantId, "payment_proof", id, fileId, type);
    const tooMany = (): ConflictException =>
      new ConflictException({
        code: "too_many_files",
        message: `A payment carries at most ${String(ATTACHMENTS_MAX)} files`,
      });
    const allowed = await this.tdb.run(async (tx) => {
      await this.payment(tx, id);
      return (await findAttachments(tx, { kind: "payment_proof", entityId: id })).length < ATTACHMENTS_MAX;
    });
    if (!allowed) throw tooMany();
    // The file first, then the row that points at it: a row never points at nothing.
    await this.storage.put(key, body, type).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The file cannot be kept right now. Please try again in a moment.",
      });
    });
    try {
      return await this.tdb.run(async (tx) => {
        const { invoice } = await this.payment(tx, id);
        const added = await addAttachment(tx, {
          id: fileId,
          tenantId: v.tenantId,
          userId: v.userId || null,
          kind: "payment_proof",
          entityId: id,
          fileName: safeFileName(typed, type),
          contentType: type,
          bytes: body.length,
          sha256: createHash("sha256").update(body).digest("hex"),
          objectKey: key,
          max: ATTACHMENTS_MAX,
        });
        if (!added) throw tooMany();
        return this.view(tx, invoice);
      });
    } catch (err) {
      await this.storage.delete(key).catch(() => undefined);
      throw err;
    }
  }

  /** A proof as it was attached, checked against the checksum that was recorded then. */
  @RequirePermissions("invoices.read")
  @Get("payments/:id/proofs/:fileId/file")
  @ApiProduces(...UPLOAD_TYPES)
  @ApiResponse({ status: 200, description: "The file" })
  async proofFile(
    @Param("id", idParam) id: string,
    @Param("fileId", idParam) fileId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const proof = await this.tdb.run(async (tx) => {
      await this.payment(tx, id);
      const [found] = await findAttachments(tx, { kind: "payment_proof", entityId: id, id: fileId });
      if (!found) throw new NotFoundException({ code: "not_found", message: "File not found" });
      return found;
    });
    const file = await this.storage.get(proof.objectKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The file cannot be read right now. Please try again in a moment.",
      });
    });
    // Evidence is never quietly replaced: a file that is gone or changed is reported, and its row stays.
    if (!file || createHash("sha256").update(file.body).digest("hex") !== proof.sha256)
      throw new ConflictException({
        code: "file_damaged",
        message: "The stored file is missing or has changed",
      });
    res.setHeader("Content-Type", proof.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${proof.fileName.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(proof.fileName)}`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /** Removes a proof that was attached by mistake. The audit log keeps that it was there. */
  @RequirePermissions("invoices.write")
  @AuditEntity({ type: "payment_proof", captureResult: true })
  @Delete("payments/:id/proofs/:fileId")
  @HttpCode(200)
  @ApiZodResponse(200, paymentsView)
  async detach(
    @Param("id", idParam) id: string,
    @Param("fileId", idParam) fileId: string,
  ): Promise<PaymentsView> {
    const { view, stale } = await this.tdb.run(async (tx) => {
      const { invoice } = await this.payment(tx, id);
      const stale = await deleteAttachment(tx, { kind: "payment_proof", entityId: id, id: fileId });
      if (!stale) throw new NotFoundException({ code: "not_found", message: "File not found" });
      return { view: await this.view(tx, invoice), stale };
    });
    await this.storage.delete(stale).catch(() => undefined);
    return view;
  }

  /** The language to print in, the letterhead, and what an issued invoice says about the firm and the client. */
  private async printing(tx: TenantTx, invoice: InvoiceRow, asked: Locale | undefined) {
    const details = invoiceDetailsSchema.safeParse(invoice.details);
    if (!details.success || !invoice.number || !invoice.issueDate)
      throw new ConflictException({ code: "invoice_not_issued", message: "The invoice was never issued" });
    const tenant = await tx.tenants.findUnique({
      where: { id: this.viewer().tenantId },
      select: { default_locale: true, region: true },
    });
    const locale = asked ?? LOCALES.find((l) => l === tenant?.default_locale) ?? "en";
    const { letterhead, logo } = await readLetterhead(tx);
    return {
      locale,
      d: details.data,
      number: invoice.number,
      issueDate: invoice.issueDate,
      letterhead: { name: details.data.seller.name, logo: null, ...letterhead },
      logo: logo ? { key: logo.key, sha256: logo.sha256, contentType: logo.contentType } : null,
      words: (minor: number): string =>
        amountInWords(BigInt(minor), invoice.currency, wordsSystemFor(locale, tenant?.region ?? "")),
    };
  }

  /** Asks for the receipt of a payment as a PDF. A payment that was taken back has no receipt to hand out. */
  @RequirePermissions("invoices.read")
  @AuditEntity({ type: "receipt_document" })
  @Post("payments/:id/pdf")
  @HttpCode(202)
  @ApiZodBody(printRequest)
  @ApiZodResponse(202, printedView, "Accepted")
  async receiptPdf(
    @Param("id", idParam) id: string,
    @ZodBody(printRequest) body: z.infer<typeof printRequest>,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      const { payment, invoice } = await this.payment(tx, id);
      if (payment.voidedAt) {
        throw new ConflictException({ code: "payment_voided", message: "This payment was taken back" });
      }
      const p = await this.printing(tx, invoice, body.locale);
      const document: ReceiptDocumentInput = {
        locale: p.locale,
        letterhead: p.letterhead,
        number: payment.receiptNumber,
        paidOn: payment.paidOn,
        currency: payment.currency,
        amountMinor: payment.amountMinor,
        amountInWords: p.words(payment.amountMinor),
        method: payment.method,
        reference: payment.reference,
        from: { name: p.d.buyer.name, lines: p.d.buyer.lines },
        seller: { taxNumber: p.d.seller.taxNumber },
        invoice: { number: p.number, date: p.issueDate },
        notes: payment.notes,
      };
      const row = await this.printed.request(tx, {
        kind: "receipt",
        entityId: id,
        locale: p.locale,
        input: { document, logo: p.logo },
      });
      return this.printed.view(row, printedFileName(payment.receiptNumber, p.locale, "receipt"));
    });
  }

  @RequirePermissions("invoices.read")
  @Get("payments/:id/pdf/:documentId")
  @ApiZodResponse(200, printedView)
  async receiptPdfState(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      const { payment } = await this.payment(tx, id);
      const row = await this.printed.find(tx, "receipt", id, documentId);
      return this.printed.view(row, printedFileName(payment.receiptNumber, row.locale, "receipt"));
    });
  }

  @RequirePermissions("invoices.read")
  @Get("payments/:id/pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async receiptPdfFile(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { payment, row } = await this.tdb.run(async (tx) => ({
      payment: (await this.payment(tx, id)).payment,
      row: await this.printed.find(tx, "receipt", id, documentId),
    }));
    return this.printed.send(res, row, printedFileName(payment.receiptNumber, row.locale, "receipt"));
  }

  private async creditNote(tx: TenantTx, id: string): Promise<{ note: CreditNoteRow; invoice: InvoiceRow }> {
    const note = await getCreditNote(tx, id);
    if (!note || !(await this.sees(tx, note.projectId)))
      throw new NotFoundException({ code: "not_found", message: "Credit note not found" });
    return { note, invoice: await this.invoice(tx, note.invoiceId) };
  }

  /** Asks for a credit note as a PDF: laid out like the invoice it takes back, with its own number and the reason. */
  @RequirePermissions("invoices.read")
  @AuditEntity({ type: "credit_note_document" })
  @Post("credit-notes/:id/pdf")
  @HttpCode(202)
  @ApiZodBody(printRequest)
  @ApiZodResponse(202, printedView, "Accepted")
  async creditNotePdf(
    @Param("id", idParam) id: string,
    @ZodBody(printRequest) body: z.infer<typeof printRequest>,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      const { note, invoice } = await this.creditNote(tx, id);
      const p = await this.printing(tx, invoice, body.locale);
      // On paper a credit note states what it takes back as amounts of more than nothing.
      const document: InvoiceDocumentInput = {
        locale: p.locale,
        letterhead: p.letterhead,
        kind: "credit_note",
        number: note.number,
        against: { number: p.number, date: p.issueDate, reason: note.reason },
        issueDate: note.issueDate,
        dueDate: null,
        currency: note.currency,
        seller: { taxNumber: p.d.seller.taxNumber },
        buyer: p.d.buyer,
        placeOfSupply: p.d.placeOfSupply,
        contractNumber: p.d.contractNumber,
        label: invoice.label,
        serviceCode: p.d.serviceCode,
        amounts: {
          groups: note.amounts.groups.map((group) => ({
            rate: group.rate,
            taxableMinor: -group.taxableMinor,
            components: group.components.map((c) => ({ ...c, amountMinor: -c.amountMinor })),
          })),
          taxableMinor: -note.amounts.taxableMinor,
          roundingMinor: -note.amounts.roundingMinor,
          totalMinor: -note.amounts.totalMinor,
        },
        amountInWords: p.words(-note.totalMinor),
        upi: null,
        bank: null,
        notes: null,
      };
      const row = await this.printed.request(tx, {
        kind: "credit_note",
        entityId: id,
        locale: p.locale,
        input: { document, logo: p.logo },
      });
      return this.printed.view(row, printedFileName(note.number, p.locale, "credit-note"));
    });
  }

  @RequirePermissions("invoices.read")
  @Get("credit-notes/:id/pdf/:documentId")
  @ApiZodResponse(200, printedView)
  async creditNotePdfState(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      const { note } = await this.creditNote(tx, id);
      const row = await this.printed.find(tx, "credit_note", id, documentId);
      return this.printed.view(row, printedFileName(note.number, row.locale, "credit-note"));
    });
  }

  @RequirePermissions("invoices.read")
  @Get("credit-notes/:id/pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async creditNotePdfFile(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { note, row } = await this.tdb.run(async (tx) => ({
      note: (await this.creditNote(tx, id)).note,
      row: await this.printed.find(tx, "credit_note", id, documentId),
    }));
    return this.printed.send(res, row, printedFileName(note.number, row.locale, "credit-note"));
  }
}
