import { createHash } from "node:crypto";
import {
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import { formatChangeOrderNumber, handoverSchema, type HandoverInput } from "@designos/config";
import {
  countSiteItems,
  crmSettings,
  findChangeOrders,
  findContracts,
  findHandover,
  findInspections,
  findProjects,
  findSiteItems,
  getQuoteVersion,
  projectFiles,
  saveHandover,
  type TenantTx,
} from "@designos/db";
import { LOCALES } from "@designos/i18n/locales";
import type { ObjectStore } from "@designos/integrations-storage";
import type { HandoverDocumentInput } from "@designos/pdf-templates";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import {
  PrintedDocuments,
  printedFileName,
  printedView,
  printRequest,
  type PrintedView,
} from "../common/printed-documents.js";
import { zip } from "../common/zip.js";
import { ZodValidationPipe } from "../common/zod.js";
import { valueAsSigned } from "../contracts/contract-model.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { STORAGE } from "../tokens.js";

const idParam = new ZodValidationPipe(z.uuid());

/** The pack is put together in memory: beyond this it is too much for one download. */
const PACK_MAX_BYTES = 150_000_000;

const handoverView = z.object({
  project: z.object({ id: z.uuid(), name: z.string() }),
  client: z.string().nullable(),
  today: z.iso.date(),
  handedOverOn: z.iso.date().nullable(),
  warrantyNotes: z.string().nullable(),
  notes: z.string().nullable(),
  /** The signed contract the work was done under, with what it is worth now; null when there is none. */
  contract: z
    .object({
      id: z.uuid(),
      number: z.string(),
      currency: z.string().length(3),
      valueMinor: z.number().int(),
      changeOrders: z.number().int(),
    })
    .nullable(),
  snags: z.object({ raised: z.number().int(), closed: z.number().int(), open: z.number().int() }),
  inspections: z.object({ done: z.number().int(), open: z.number().int() }),
  /** How many files the pack's zip would hold. */
  files: z.object({ documents: z.number().int(), signed: z.number().int(), photos: z.number().int() }),
  /** What a careful handover would still wait for. */
  warnings: z.array(z.enum(["snags_open", "inspections_open", "no_contract", "no_date"])),
  /** What the caller may do with it now. */
  actions: z.array(z.enum(["edit"])),
});
type HandoverView = z.infer<typeof handoverView>;

const notFound = (): NotFoundException =>
  new NotFoundException({ code: "not_found", message: "Project not found" });

/**
 * The handover pack (PRD M13, Phase 5 S8; P5-Q16). Whoever inspects (`site.manage`) notes the day of the
 * handover and the warranty. The pack is a PDF, printed like every other document (what was built, the contract
 * value as signed with its change orders, the snags and inspections, the warranty), and a zip of the project's
 * documents: the printed contracts, change orders, invoices, credit notes and receipts, the signed copies, and
 * the photos of the site. Every figure in the PDF is one that was kept or that `packages/calc` gave. Everyone on
 * the project can take the pack. Every mutation is audited.
 */
@ApiTags("site")
@Controller("handovers/:projectId")
export class HandoverController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
    @Inject(STORAGE) private readonly storage: ObjectStore,
  ) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      seesAllProjects: has("projects.read_all"),
      canManage: has("site.manage"),
    };
  }

  /** The project, if the caller can see it; otherwise "not found", as for the project itself. */
  private async project(tx: TenantTx, projectId: string) {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects || !v.userId ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw notFound();
    return project;
  }

  /** The signed contract a project's work was done under: the first one that was signed. */
  private async contract(tx: TenantTx, projectId: string) {
    const signed = (await findContracts(tx, { projectId })).filter((c) => c.status === "signed");
    return signed.sort((a, b) => (a.signedAt?.getTime() ?? 0) - (b.signedAt?.getTime() ?? 0))[0] ?? null;
  }

  private async view(tx: TenantTx, projectId: string): Promise<HandoverView> {
    const v = this.viewer();
    const project = await this.project(tx, projectId);
    const { timezone } = await crmSettings(tx, v.tenantId);
    const handover = await findHandover(tx, projectId);
    const contract = await this.contract(tx, projectId);
    const agreed = contract
      ? (await findChangeOrders(tx, { contractId: contract.id })).filter((o) => o.status === "signed")
      : [];
    const counted = (await countSiteItems(tx, projectId)).filter((c) => c.kind === "snag");
    const of = (status: string): number => counted.find((c) => c.status === status)?.n ?? 0;
    const inspections = await findInspections(tx, { projectId });
    const files = await projectFiles(tx, projectId);
    const snags = {
      raised: of("open") + of("fixed") + of("closed"),
      closed: of("closed"),
      open: of("open") + of("fixed"),
    };
    const open = inspections.filter((i) => i.status === "open").length;
    return {
      project: { id: project.id, name: project.name },
      client: project.client.name,
      today: new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date()),
      handedOverOn: handover.handedOverOn,
      warrantyNotes: handover.warrantyNotes,
      notes: handover.notes,
      contract: contract
        ? {
            id: contract.id,
            number: contract.number,
            currency: contract.currency,
            valueMinor: contract.totalMinor,
            changeOrders: agreed.length,
          }
        : null,
      snags,
      inspections: { done: inspections.length - open, open },
      files: {
        documents: files.filter((f) => f.folder === "documents").length,
        signed: files.filter((f) => f.folder === "signed").length,
        photos: files.filter((f) => f.folder === "photos").length,
      },
      warnings: [
        ...(snags.open > 0 ? (["snags_open"] as const) : []),
        ...(open > 0 ? (["inspections_open"] as const) : []),
        ...(contract ? [] : (["no_contract"] as const)),
        ...(handover.handedOverOn ? [] : (["no_date"] as const)),
      ],
      actions: v.canManage ? ["edit"] : [],
    };
  }

  @RequirePermissions("site.read")
  @Get()
  @ApiZodResponse(200, handoverView)
  async get(@Param("projectId", idParam) projectId: string): Promise<HandoverView> {
    return this.tdb.run((tx) => this.view(tx, projectId));
  }

  /** Notes the day of the handover, the warranty and anything else to say. */
  @RequirePermissions("site.manage")
  @AuditEntity({ type: "handover", captureResult: true })
  @Put()
  @ApiZodBody(handoverSchema)
  @ApiZodResponse(200, handoverView)
  async save(
    @Param("projectId", idParam) projectId: string,
    @ZodBody(handoverSchema) body: HandoverInput,
  ): Promise<HandoverView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      await saveHandover(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        projectId,
        handover: {
          handedOverOn: body.handedOverOn ?? null,
          warrantyNotes: body.warrantyNotes ?? null,
          notes: body.notes ?? null,
        },
      });
      return this.view(tx, projectId);
    });
  }

  /** Asks for the handover pack's PDF in a language. The same content is printed once. */
  @RequirePermissions("site.read")
  @AuditEntity({ type: "handover_document" })
  @Post("pdf")
  @HttpCode(202)
  @ApiZodBody(printRequest)
  @ApiZodResponse(202, printedView, "Accepted")
  async requestPdf(
    @Param("projectId", idParam) projectId: string,
    @ZodBody(printRequest) body: z.infer<typeof printRequest>,
  ): Promise<PrintedView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const project = await this.project(tx, projectId);
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { name: true, default_locale: true },
      });
      const locale = body.locale ?? LOCALES.find((l) => l === tenant?.default_locale) ?? "en";
      const { letterhead, logo } = await readLetterhead(tx);
      const handover = await findHandover(tx, projectId);
      const contract = await this.contract(tx, projectId);
      const agreed = contract
        ? (await findChangeOrders(tx, { contractId: contract.id }))
            .filter((o) => o.status === "signed")
            .sort((a, b) => a.seq - b.seq)
        : [];
      const quote = contract
        ? await getQuoteVersion(tx, { quoteId: contract.quoteId, versionNo: contract.quoteVersionNo })
        : null;
      const snags = await findSiteItems(tx, { projectId, kind: "snag" });
      const inspections = await findInspections(tx, { projectId });
      const document: HandoverDocumentInput = {
        locale,
        letterhead: { name: tenant?.name ?? "", logo: null, ...letterhead },
        project: project.name,
        client: project.client.name,
        handedOverOn: handover.handedOverOn,
        work: (quote?.sections ?? [])
          .map((section) => ({
            title: section.title,
            lines: section.lines.map((line) => line.description).filter((d) => d.trim() !== ""),
          }))
          .filter((section) => section.lines.length > 0),
        contract: contract
          ? {
              number: contract.number,
              currency: contract.currency,
              // What it was signed for is the engine's: the value now with what each change order did taken back.
              signedMinor: valueAsSigned(contract, agreed).totalMinor,
              changes: agreed.map((order) => ({
                number: formatChangeOrderNumber(order.seq),
                title: order.title,
                totalMinor: order.totalMinor,
              })),
              valueMinor: contract.totalMinor,
            }
          : null,
        snags: {
          raised: snags.length,
          closed: snags.filter((s) => s.status === "closed").length,
          open: snags
            .filter((s) => s.status !== "closed")
            .sort((a, b) => a.seq - b.seq)
            .map((s) => ({ number: s.seq, title: s.title, fixed: s.status === "fixed" })),
        },
        inspections: [...inspections]
          .sort((a, b) => a.inspectedOn.localeCompare(b.inspectedOn))
          .map((i) => ({
            title: i.title,
            date: i.inspectedOn,
            pass: i.counts.pass,
            fail: i.counts.fail,
            na: i.counts.na,
            done: i.status === "done",
          })),
        warrantyNotes: handover.warrantyNotes,
        notes: handover.notes,
      };
      const printed = await this.printed.request(tx, {
        kind: "handover_pack",
        entityId: projectId,
        locale,
        input: {
          document,
          logo: logo ? { key: logo.key, sha256: logo.sha256, contentType: logo.contentType } : null,
        },
      });
      return this.printed.view(printed, printedFileName("", locale, "handover"));
    });
  }

  @RequirePermissions("site.read")
  @Get("pdf/:documentId")
  @ApiZodResponse(200, printedView)
  async pdfState(
    @Param("projectId", idParam) projectId: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<PrintedView> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      const row = await this.printed.find(tx, "handover_pack", projectId, documentId);
      return this.printed.view(row, printedFileName("", row.locale, "handover"));
    });
  }

  @RequirePermissions("site.read")
  @Get("pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async pdfFile(
    @Param("projectId", idParam) projectId: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const row = await this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      return this.printed.find(tx, "handover_pack", projectId, documentId);
    });
    return this.printed.send(res, row, printedFileName("", row.locale, "handover"));
  }

  /**
   * The project's documents and photos as one zip: `documents/` (the newest printed copy of each contract,
   * change order, invoice, credit note and receipt), `signed/` (the signed copies) and `photos/`. A file that is
   * missing from the store, or is not what was stored, is left out rather than handed over.
   */
  @RequirePermissions("site.read")
  @Get("documents.zip")
  @ApiProduces("application/zip")
  @ApiResponse({ status: 200, description: "The zip" })
  async documents(
    @Param("projectId", idParam) projectId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const files = await this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      return projectFiles(tx, projectId);
    });
    const entries: { name: string; body: Uint8Array }[] = [];
    let bytes = 0;
    for (const file of files) {
      const stored = await this.storage.get(file.objectKey).catch(() => {
        throw new ServiceUnavailableException({
          code: "storage_unavailable",
          message: "The files cannot be read right now. Please try again in a moment.",
        });
      });
      if (!stored) continue;
      if (file.sha256 && createHash("sha256").update(stored.body).digest("hex") !== file.sha256) continue;
      bytes += stored.body.length;
      if (bytes > PACK_MAX_BYTES)
        throw new ConflictException({
          code: "pack_too_large",
          message: "The project's files are too many for one download",
        });
      entries.push({ name: `${file.folder}/${file.name}`, body: stored.body });
    }
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="handover-documents.zip"');
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(zip(entries));
  }
}
