import { createHash } from "node:crypto";
import {
  ConflictException,
  Controller,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import { InvoiceError, upiPaymentUri } from "@designos/calc";
import { DESIGN_CLIENT_DECISIONS, invoiceDetailsSchema, PORTAL_QUOTE_STATUSES } from "@designos/config";
import {
  findDesigns,
  findInvoiceBalances,
  findInvoices,
  findProjects,
  findQuotes,
  findReadyDocuments,
  findReadyQuoteDocuments,
  listQuoteVersions,
  type QuoteVersionSummary,
  type TenantTx,
} from "@designos/db";
import type { ObjectStore } from "@designos/integrations-storage";
import { qrCodeDataUri } from "@designos/pdf-templates";
import type { Request, Response } from "express";
import { z } from "zod";
import { Public } from "../auth/access.js";
import { standingOf } from "../billing/invoice-balance.js";
import { ApiZodResponse } from "../common/api-zod.js";
import { PrintedDocuments, printedFileName } from "../common/printed-documents.js";
import { ZodValidationPipe } from "../common/zod.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { STORAGE } from "../tokens.js";
import { portalSession } from "./portal-session.js";

const idParam = new ZodValidationPipe(z.uuid());
const localeQuery = new ZodValidationPipe(z.string().max(8).optional());

const projectView = z.object({
  project: z.object({ id: z.uuid(), name: z.string(), status: z.string(), since: z.iso.datetime() }),
  /** Each quote as it last went out to the client: never a draft, never a version that was replaced. */
  quotes: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      title: z.string().nullable(),
      versionNo: z.number().int(),
      status: z.string(),
      issueDate: z.string().nullable(),
      validUntil: z.string().nullable(),
      currency: z.string(),
      /** What the quote comes to, as it was kept when it was issued. */
      amountMinor: z.number().int(),
      /** Whether its PDF has been printed and can be downloaded. */
      pdf: z.boolean(),
    }),
  ),
  /** The designs the firm has shown to the client, each with the client's answer to that version, if given. */
  designs: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      version: z.number().int(),
      decision: z.enum(DESIGN_CLIENT_DECISIONS).nullable(),
    }),
  ),
  /** The tax invoices that were issued, with what was paid and what is still to pay. */
  invoices: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      label: z.string(),
      status: z.string(),
      issueDate: z.string(),
      dueDate: z.string().nullable(),
      currency: z.string(),
      totalMinor: z.number().int(),
      creditedMinor: z.number().int(),
      paidMinor: z.number().int(),
      outstandingMinor: z.number().int(),
      /** What can be asked for now: the outstanding amount less a retention that is still held. */
      dueNowMinor: z.number().int(),
      pdf: z.boolean(),
    }),
  ),
});
type ProjectView = z.infer<typeof projectView>;

const payView = z.object({
  number: z.string(),
  label: z.string(),
  currency: z.string(),
  outstandingMinor: z.number().int(),
  /** What is asked for now: the outstanding amount less a retention that is still held. */
  dueNowMinor: z.number().int(),
  dueDate: z.string().nullable(),
  /** A UPI request for what is due now (India, rupees), with its QR code as a picture carried in the answer. */
  upi: z.object({ uri: z.string(), qr: z.string(), address: z.string(), payeeName: z.string() }).nullable(),
  /** The bank account the invoice named when it was issued. */
  bank: z
    .object({
      accountName: z.string(),
      accountNumber: z.string(),
      bankName: z.string(),
      branch: z.string().nullable().optional(),
      code: z.string().nullable().optional(),
    })
    .nullable(),
});

const notFound = (what: string): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });

/**
 * A project as its client sees it in the portal (PRD M6; Phase 3 S9): the quotes that went out to them, their
 * invoices with what is still to pay, and the PDFs of both where one has been printed. Read-only. A project is
 * only ever looked up as one of the signed-in client's own, and a quote or an invoice only as one of that
 * project's: an id of somebody else's is "not found". Every amount is one that was kept, or is worked out by the
 * same rule in `packages/calc` as the firm's own list of what is due.
 */
@ApiTags("portal")
@Controller("public/portal/projects")
export class PortalProjectController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(STORAGE) private readonly storage: ObjectStore,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
  ) {}

  /** The project, if it is one of the signed-in client's own. */
  private async project(tx: TenantTx, req: Request, secret: string | undefined, id: string) {
    const session = await portalSession(tx, req, secret);
    const [project] = await findProjects(tx, { id, clientId: session.clientId });
    if (!project) throw notFound("Project");
    return project;
  }

  /** The version of each quote that the client may see: the newest that went out to them. */
  private async quotes(tx: TenantTx, projectId: string) {
    const out: {
      id: string;
      number: string;
      title: string | null;
      currency: string;
      version: QuoteVersionSummary;
    }[] = [];
    for (const quote of await findQuotes(tx, { projectId })) {
      const version = (await listQuoteVersions(tx, quote.id)).find((v) =>
        PORTAL_QUOTE_STATUSES.includes(v.status),
      );
      if (version)
        out.push({
          id: quote.id,
          number: quote.number,
          title: quote.title,
          currency: quote.latest.currency,
          version,
        });
    }
    return out;
  }

  @Public()
  @Get(":id")
  @ApiZodResponse(200, projectView)
  get(
    @Param("id", idParam) id: string,
    @Req() req: Request,
    @Headers("x-portal-session") secret?: string,
  ): Promise<ProjectView> {
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, req, secret, id);
      const quotes = await this.quotes(tx, project.id);
      const quotePdfs = new Set(
        (
          await findReadyQuoteDocuments(
            tx,
            quotes.map((q) => q.version.id),
          )
        ).map((d) => d.versionId),
      );
      const invoices = await findInvoiceBalances(tx, { projectId: project.id, all: true });
      const invoicePdfs = new Set(
        (await findReadyDocuments(tx, { kind: "invoice", entityIds: invoices.map((i) => i.id) })).map(
          (d) => d.entityId,
        ),
      );
      const designs = (await findDesigns(tx, { projectId: project.id })).filter(
        (d) => d.client.sharedAt !== null,
      );
      return {
        project: {
          id: project.id,
          name: project.name,
          status: project.status,
          since: project.createdAt.toISOString(),
        },
        designs: designs.map((d) => ({
          id: d.id,
          name: d.name,
          version: d.version,
          decision: d.client.decisionVersion === d.version ? d.client.decision : null,
        })),
        quotes: quotes.map((q) => ({
          id: q.id,
          number: q.number,
          title: q.title,
          versionNo: q.version.versionNo,
          status: q.version.status,
          issueDate: q.version.issueDate,
          validUntil: q.version.validUntil,
          currency: q.currency,
          amountMinor: q.version.payableMinor,
          pdf: quotePdfs.has(q.version.id),
        })),
        invoices: invoices.map((i) => {
          const { outstanding, dueNow } = standingOf(i);
          return {
            id: i.id,
            number: i.number,
            label: i.label,
            status: i.status,
            issueDate: i.issueDate,
            dueDate: i.dueDate,
            currency: i.currency,
            totalMinor: i.totalMinor,
            creditedMinor: i.creditedMinor,
            paidMinor: i.paidMinor,
            outstandingMinor: Number(outstanding.minor),
            dueNowMinor: Number(dueNow.minor),
            pdf: invoicePdfs.has(i.id),
          };
        }),
      };
    });
  }

  /** The PDF of a quote as it went out: one that was printed already, in the reader's language if there is one. */
  @Public()
  @Get(":id/quotes/:quoteId/pdf")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The quote's PDF" })
  async quotePdf(
    @Param("id", idParam) id: string,
    @Param("quoteId", idParam) quoteId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query("locale", localeQuery) locale?: string,
    @Headers("x-portal-session") secret?: string,
  ): Promise<StreamableFile> {
    const found = await this.tdb.run(async (tx) => {
      const project = await this.project(tx, req, secret, id);
      const quote = (await this.quotes(tx, project.id)).find((q) => q.id === quoteId);
      if (!quote) throw notFound("Quote");
      const ready = await findReadyQuoteDocuments(tx, [quote.version.id]);
      const document = ready.find((d) => d.locale === locale) ?? ready[0];
      if (!document?.objectKey) throw new ConflictException({ code: "not_ready", message: "No PDF yet" });
      return { quote, document, key: document.objectKey };
    });
    const file = await this.storage.get(found.key).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The PDF cannot be read right now. Please try again in a moment.",
      });
    });
    // Handed out only if it is what was stored. The firm's own page is where a broken file is made again.
    if (!file || createHash("sha256").update(file.body).digest("hex") !== found.document.sha256)
      throw new ConflictException({ code: "not_ready", message: "No PDF yet" });
    const name = printedFileName(
      `${found.quote.number}-v${String(found.quote.version.versionNo)}`,
      found.document.locale,
      "quote",
    );
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /**
   * How to pay an invoice: what can be asked for now, and the ways the invoice itself named when it was issued
   * (a UPI ID, a bank account). The UPI request is for exactly what is due now, with the invoice number as its
   * reference so that the payment can be matched; its QR code is drawn here and travels inside the answer. The
   * portal takes no money: the client pays with their own bank or UPI app, and the firm records it.
   */
  @Public()
  @Get(":id/invoices/:invoiceId/pay")
  @ApiZodResponse(200, payView)
  pay(
    @Param("id", idParam) id: string,
    @Param("invoiceId", idParam) invoiceId: string,
    @Req() req: Request,
    @Headers("x-portal-session") secret?: string,
  ): Promise<z.infer<typeof payView>> {
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, req, secret, id);
      const sums = (await findInvoiceBalances(tx, { projectId: project.id, all: true })).find(
        (i) => i.id === invoiceId,
      );
      const [invoice] = sums ? await findInvoices(tx, { id: invoiceId }) : [];
      if (!sums || !invoice) throw notFound("Invoice");
      const { outstanding, dueNow } = standingOf(sums);
      const named = invoiceDetailsSchema.safeParse(invoice.details);
      const details = named.success ? named.data : null;
      let upi: { uri: string; qr: string; address: string; payeeName: string } | null = null;
      if (details?.upi && dueNow.minor > 0n && dueNow.currency === "INR") {
        try {
          const uri = upiPaymentUri({
            payeeAddress: details.upi.address,
            payeeName: details.upi.payeeName,
            amount: dueNow,
            reference: sums.number,
          });
          upi = {
            uri,
            qr: qrCodeDataUri(uri),
            address: details.upi.address,
            payeeName: details.upi.payeeName,
          };
        } catch (err) {
          // Something the UPI text cannot carry: the invoice is then paid by bank transfer.
          if (!(err instanceof InvoiceError)) throw err;
        }
      }
      return {
        number: sums.number,
        label: sums.label,
        currency: sums.currency,
        outstandingMinor: Number(outstanding.minor),
        dueNowMinor: Number(dueNow.minor),
        dueDate: sums.dueDate,
        upi,
        bank: dueNow.minor > 0n && details?.bank ? details.bank : null,
      };
    });
  }

  /** The PDF of an invoice that was issued: one that was printed already. */
  @Public()
  @Get(":id/invoices/:invoiceId/pdf")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The invoice's PDF" })
  async invoicePdf(
    @Param("id", idParam) id: string,
    @Param("invoiceId", idParam) invoiceId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query("locale", localeQuery) locale?: string,
    @Headers("x-portal-session") secret?: string,
  ): Promise<StreamableFile> {
    const found = await this.tdb.run(async (tx) => {
      const project = await this.project(tx, req, secret, id);
      const invoice = (await findInvoiceBalances(tx, { projectId: project.id, all: true })).find(
        (i) => i.id === invoiceId,
      );
      if (!invoice) throw notFound("Invoice");
      const ready = await findReadyDocuments(tx, { kind: "invoice", entityIds: [invoice.id] });
      const document = ready.find((d) => d.locale === locale) ?? ready[0];
      if (!document) throw new ConflictException({ code: "not_ready", message: "No PDF yet" });
      return { invoice, document };
    });
    return this.printed.send(
      res,
      found.document,
      printedFileName(found.invoice.number, found.document.locale, "invoice"),
    );
  }
}
