import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  ATTACHMENTS_MAX,
  cancelContractSchema,
  CONTRACT_ACTIONS,
  CONTRACT_STATUSES,
  CONTRACT_TRANSITIONS,
  contractDocumentSchema,
  contractScheduleSchema,
  contractValueSchema,
  createContractSchema,
  formatChangeOrderNumber,
  formatContractNumber,
  MERGE_FIELDS,
  mergeDocument,
  safeFileName,
  signContractSchema,
  sniffUploadType,
  updateContractSchema,
  UPLOAD_TYPES,
  type ContractAction,
  type ContractDocumentContent,
  type Merged,
  type MergeValues,
} from "@designos/config";
import {
  addAttachment,
  attachmentKey,
  createContract,
  deleteAttachment,
  deleteContract,
  deleteDocuments,
  findAttachments,
  findChangeOrders,
  findContracts,
  findContractTemplates,
  findProjects,
  findQuotes,
  getDocument,
  getQuoteVersion,
  listQuoteVersions,
  moveContract,
  nextContractSequence,
  releaseRetention,
  requestDocument,
  updateContract,
  type AttachmentRow,
  type ContractRow,
  type DocumentRow,
  type TenantTx,
} from "@designos/db";
import { INTL_TAG, LOCALES, type Locale } from "@designos/i18n/locales";
import { formatMoney } from "@designos/i18n/money";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import type { ObjectStore } from "@designos/integrations-storage";
import { createHash, randomUUID } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { readBillingSettings } from "../billing/billing-settings.controller.js";
import type { JobQueue } from "../imports/job-queue.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { compute } from "../quotes/quote-model.js";
import { hashStable } from "../quotes/quote-pdf.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { JOB_QUEUE, STORAGE } from "../tokens.js";
import { scheduleFromQuote, valueAsSigned, valueFromQuote } from "./contract-model.js";
import { contractDocumentInput, contractPdfFileName } from "./contract-pdf.js";

const idParam = new ZodValidationPipe(z.uuid());

/**
 * The steps of a contract's life, plus changing and removing one that has not gone out, and attaching the signed
 * copy to one that is signed.
 */
const STEPS = [...CONTRACT_ACTIONS, "edit", "delete", "attach", "release"] as const;
type Step = (typeof STEPS)[number];

const contractSummary = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string().nullable(),
  status: z.enum(CONTRACT_STATUSES),
  projectId: z.uuid(),
  quoteId: z.uuid(),
  quoteNumber: z.string(),
  quoteVersionNo: z.number().int(),
  currency: z.string().length(3),
  totalMinor: z.number().int(),
  createdAt: z.iso.datetime(),
  signedAt: z.iso.datetime().nullable(),
});
const contractList = z.object({ items: z.array(contractSummary) });

const contractView = contractSummary.extend({
  /** The workspace's time zone, for showing when things happened. */
  timezone: z.string(),
  /** What was agreed, as invoices will show it: taxable amount per rate, each tax, rounding and total. */
  value: contractValueSchema,
  schedule: contractScheduleSchema,
  /** Percent held back from each invoice until handover. */
  retentionPercent: z.string(),
  /** The total in words, the way the workspace writes amounts. */
  amountInWords: z.string(),
  /**
   * The contract's wording as it is kept (`document`), and as it reads with its merge fields filled in
   * (`documentMerged`). Once the contract has gone out the two are the same, and `mergedAt` says since when.
   */
  document: contractDocumentSchema,
  documentMerged: contractDocumentSchema,
  mergedAt: z.iso.datetime().nullable(),
  /** Every merge field with what it gives for this contract now; null when there is nothing to give yet. */
  mergeFields: z.array(z.object({ name: z.enum(MERGE_FIELDS), value: z.string().nullable() })),
  /** What keeps the wording from going out: things written like a merge field that are none, and fields with nothing to give. */
  documentIssues: z.object({ unknown: z.array(z.string()), empty: z.array(z.enum(MERGE_FIELDS)) }),
  /** The signed copies that were uploaded (a scan, or photographs of the pages), oldest first. */
  signedCopies: z.array(
    z.object({
      id: z.uuid(),
      fileName: z.string(),
      contentType: z.enum(UPLOAD_TYPES),
      bytes: z.number().int(),
      sha256: z.string(),
      uploadedAt: z.iso.datetime(),
      uploadedBy: z.string().nullable(),
    }),
  ),
  /** What the caller may do to the contract, now. */
  actions: z.array(z.enum(STEPS)),
  /** Who moved the contract along and when; names as the workspace knows them. */
  history: z.object({
    createdBy: z.string().nullable(),
    sentAt: z.iso.datetime().nullable(),
    sentBy: z.string().nullable(),
    /** Who signed for the client, as it was recorded, and who recorded it. */
    signedByName: z.string().nullable(),
    signedRecordedBy: z.string().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelledBy: z.string().nullable(),
    cancelReason: z.string().nullable(),
    /** When the retention was released, so that what was held back on the invoices fell due, and by whom. */
    retentionReleasedAt: z.iso.datetime().nullable(),
    retentionReleasedBy: z.string().nullable(),
  }),
});
type ContractView = z.infer<typeof contractView>;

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

const toSummary = (c: ContractRow): z.infer<typeof contractSummary> => ({
  id: c.id,
  number: c.number,
  title: c.title,
  status: c.status,
  projectId: c.projectId,
  quoteId: c.quoteId,
  quoteNumber: c.quoteNumber,
  quoteVersionNo: c.quoteVersionNo,
  currency: c.currency,
  totalMinor: c.totalMinor,
  createdAt: c.createdAt.toISOString(),
  signedAt: c.signedAt?.toISOString() ?? null,
});

/**
 * Contracts (PRD M9, Phase 4 S2). A contract is made from the accepted version of a quote and keeps what was
 * agreed: the value as `packages/calc` worked it out, and the payment schedule. Like a quote it is reached through
 * its project. `contracts.write` prepares one; `contracts.approve` sends it for signature, records the signature
 * or cancels it. This controller never adds, multiplies or rounds money itself. Every mutation is audited by the
 * interceptor.
 */
@ApiTags("contracts")
@Controller()
export class ContractsController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(STORAGE) private readonly storage: ObjectStore,
  ) {}

  /** Removes stored files that nothing points at any more. A store that cannot be reached leaves them behind. */
  private async removeFiles(keys: readonly string[]): Promise<void> {
    await Promise.all(keys.map((key) => this.storage.delete(key).catch(() => undefined)));
  }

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

  /** What the caller may do to a contract in its state. */
  private steps(contract: ContractRow): Step[] {
    const v = this.viewer();
    const steps: Step[] = [];
    if (v.canWrite && contract.status === "draft") steps.push("edit");
    if (v.canApprove)
      steps.push(...CONTRACT_ACTIONS.filter((a) => CONTRACT_TRANSITIONS[a].from.includes(contract.status)));
    if (v.canWrite && contract.status === "draft") steps.push("delete");
    if (v.canApprove && contract.status === "signed") steps.push("attach");
    // What was held back on the invoices falls due at handover: someone who may approve says when that is.
    if (
      v.canApprove &&
      contract.status === "signed" &&
      Number(contract.retentionPercent) > 0 &&
      !contract.retentionReleasedAt
    )
      steps.push("release");
    return steps;
  }

  /**
   * What each merge field gives for a contract: names, the address of the property, and the contract's number,
   * day and value written the way the workspace writes them. Nothing is worked out: the total is the one kept.
   */
  private async mergeValues(tx: TenantTx, contract: ContractRow): Promise<MergeValues> {
    const tenant = await tx.tenants.findUnique({
      where: { id: this.viewer().tenantId },
      select: { name: true, default_locale: true, region: true, timezone: true },
    });
    const [project] = await findProjects(tx, { id: contract.projectId });
    const locale = LOCALES.find((l) => l === tenant?.default_locale) ?? "en";
    const p = project?.property;
    const address = [
      p?.addressLine1,
      p?.addressLine2,
      p?.locality,
      p?.city,
      [p?.region, p?.postalCode].filter((part): part is string => !!part).join(" "),
    ]
      .filter((part): part is string => !!part)
      .join(", ");
    return {
      "workspace.name": tenant?.name ?? "",
      "client.name": project?.client.name ?? "",
      "project.name": project?.name ?? "",
      "property.address": address,
      "contract.number": contract.number,
      "contract.date": new Intl.DateTimeFormat(INTL_TAG[locale], {
        dateStyle: "long",
        timeZone: tenant?.timezone ?? "UTC",
      }).format(contract.createdAt),
      "contract.total": formatMoney(contract.totalMinor, contract.currency, locale),
      "contract.total_words": amountInWords(
        BigInt(contract.totalMinor),
        contract.currency,
        wordsSystemFor(locale, tenant?.region ?? ""),
      ),
      "quote.number": contract.quoteNumber,
    };
  }

  /** The wording as it reads now: filled in from the contract until it has gone out, as it went out after that. */
  private async merged(
    tx: TenantTx,
    contract: ContractRow,
  ): Promise<Merged<ContractDocumentContent> & { values: MergeValues }> {
    const values = await this.mergeValues(tx, contract);
    return contract.mergedAt
      ? { merged: contract.document, unknown: [], empty: [], values }
      : { ...mergeDocument(contract.document, values), values };
  }

  private async view(tx: TenantTx, contract: ContractRow): Promise<ContractView> {
    const tenant = await tx.tenants.findUnique({
      where: { id: this.viewer().tenantId },
      select: { default_locale: true, region: true, timezone: true },
    });
    const wording = await this.merged(tx, contract);
    const copies = await findAttachments(tx, { kind: "contract_signed_copy", entityId: contract.id });
    const people = [
      contract.createdBy,
      contract.sentBy,
      contract.signedRecordedBy,
      contract.cancelledBy,
      contract.retentionReleasedBy,
      ...copies.map((copy) => copy.createdBy),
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
      ...toSummary(contract),
      timezone: tenant?.timezone ?? "UTC",
      value: contract.value,
      schedule: contract.schedule,
      retentionPercent: contract.retentionPercent,
      amountInWords: amountInWords(
        BigInt(contract.totalMinor),
        contract.currency,
        wordsSystemFor(tenant?.default_locale ?? "en", tenant?.region ?? ""),
      ),
      document: contract.document,
      documentMerged: wording.merged,
      mergedAt: contract.mergedAt?.toISOString() ?? null,
      mergeFields: MERGE_FIELDS.map((name) => {
        const value = wording.values[name]?.trim() ?? "";
        return { name, value: value === "" ? null : value };
      }),
      documentIssues: { unknown: wording.unknown, empty: wording.empty },
      signedCopies: copies.map((copy) => ({
        id: copy.id,
        fileName: copy.fileName,
        contentType: copy.contentType,
        bytes: copy.bytes,
        sha256: copy.sha256,
        uploadedAt: copy.createdAt.toISOString(),
        uploadedBy: name(copy.createdBy),
      })),
      actions: this.steps(contract),
      history: {
        createdBy: name(contract.createdBy),
        sentAt: contract.sentAt?.toISOString() ?? null,
        sentBy: name(contract.sentBy),
        signedByName: contract.signedByName,
        signedRecordedBy: name(contract.signedRecordedBy),
        cancelledAt: contract.cancelledAt?.toISOString() ?? null,
        cancelledBy: name(contract.cancelledBy),
        cancelReason: contract.cancelReason,
        retentionReleasedAt: contract.retentionReleasedAt?.toISOString() ?? null,
        retentionReleasedBy: name(contract.retentionReleasedBy),
      },
    };
  }

  /** "Today" on the workspace's calendar, not the server's. */
  private async today(tx: TenantTx): Promise<string> {
    const tenant = await tx.tenants.findUnique({
      where: { id: this.viewer().tenantId },
      select: { timezone: true },
    });
    return new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" }).format(new Date());
  }

  @RequirePermissions("contracts.read")
  @Get("projects/:id/contracts")
  @ApiZodResponse(200, contractList)
  async list(@Param("id", idParam) projectId: string): Promise<z.infer<typeof contractList>> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      return { items: (await findContracts(tx, { projectId })).map(toSummary) };
    });
  }

  /**
   * Makes a contract from a quote's accepted version: a number, the value as the quote was worked out, and its
   * payment schedule. A quote has one contract in force; a cancelled one makes room for another.
   */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "contract" })
  @Post("quotes/:id/contract")
  @ApiZodBody(createContractSchema)
  @ApiZodResponse(201, contractView, "Created")
  async create(
    @Param("id", idParam) quoteId: string,
    @ZodBody(createContractSchema) body: z.infer<typeof createContractSchema>,
  ): Promise<ContractView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const [quote] = await findQuotes(tx, { id: quoteId });
      if (!quote) throw new NotFoundException({ code: "not_found", message: "Quote not found" });
      await this.project(tx, quote.projectId, "Quote");
      const accepted = (await listQuoteVersions(tx, quoteId)).find((x) => x.status === "accepted");
      if (!accepted) {
        throw new ConflictException({
          code: "quote_not_accepted",
          message: "A contract is made from a quote the client has accepted",
        });
      }
      const version = await getQuoteVersion(tx, { quoteId, versionNo: accepted.versionNo });
      if (!version) throw new Error("The accepted version is not readable");
      const { result } = compute(version);
      // The wording is a copy of the template that was chosen, or of the workspace's default; none if it has none.
      const [template] = await findContractTemplates(
        tx,
        body.templateId ? { id: body.templateId } : { onlyDefault: true },
      );
      if (body.templateId && !template)
        throw new NotFoundException({ code: "template_not_found", message: "Template not found" });
      const year = Number((await this.today(tx)).slice(0, 4));
      const number = formatContractNumber(
        (await readBillingSettings(tx)).contractPrefix,
        year,
        await nextContractSequence(tx, v.tenantId, year),
      );
      const made = await createContract(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        projectId: quote.projectId,
        quoteId,
        quoteVersionId: version.id,
        number,
        title: quote.title,
        currency: version.currency,
        value: valueFromQuote(result),
        schedule: scheduleFromQuote(version.schedule, result),
        ...(template ? { document: template.content } : {}),
      });
      if (!made) {
        throw new ConflictException({
          code: "contract_exists",
          message: "This quote already has a contract",
        });
      }
      return this.view(tx, await this.contract(tx, made.id));
    });
  }

  @RequirePermissions("contracts.read")
  @Get("contracts/:id")
  @ApiZodResponse(200, contractView)
  async get(@Param("id", idParam) id: string): Promise<ContractView> {
    return this.tdb.run(async (tx) => this.view(tx, await this.contract(tx, id)));
  }

  /** Changes the title or the retention of a contract that has not gone out. */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "contract" })
  @Patch("contracts/:id")
  @ApiZodBody(updateContractSchema)
  @ApiZodResponse(200, contractView)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(updateContractSchema) body: z.infer<typeof updateContractSchema>,
  ): Promise<ContractView> {
    return this.tdb.run(async (tx) => {
      await this.contract(tx, id);
      const changed = await updateContract(tx, id, {
        ...(body.title === undefined ? {} : { title: body.title === "" ? null : body.title }),
        ...(body.retentionPercent === undefined ? {} : { retentionPercent: body.retentionPercent }),
      });
      if (!changed) {
        throw new ConflictException({
          code: "contract_wrong_state",
          message: "Only a contract that has not gone out can be changed",
        });
      }
      return this.view(tx, await this.contract(tx, id));
    });
  }

  /** Saves the wording of a contract that has not gone out, as a whole. Merge fields stay as they are written. */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "contract" })
  @Put("contracts/:id/document")
  @ApiZodBody(contractDocumentSchema)
  @ApiZodResponse(200, contractView)
  async saveDocument(
    @Param("id", idParam) id: string,
    @ZodBody(contractDocumentSchema) body: ContractDocumentContent,
  ): Promise<ContractView> {
    return this.tdb.run(async (tx) => {
      await this.contract(tx, id);
      if (!(await updateContract(tx, id, { document: body }))) {
        throw new ConflictException({
          code: "contract_wrong_state",
          message: "Only a contract that has not gone out can be changed",
        });
      }
      return this.view(tx, await this.contract(tx, id));
    });
  }

  /**
   * Takes one step in a contract's life. A step that does not exist from the contract's state is refused with the
   * reason, also when someone else took it a moment before.
   */
  private async take(
    id: string,
    action: ContractAction,
    detail: { signedByName?: string; signedAt?: Date; reason?: string } = {},
  ): Promise<ContractView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const contract = await this.contract(tx, id);
      const move = CONTRACT_TRANSITIONS[action];
      const wrongState = (): ConflictException =>
        new ConflictException({
          code: "contract_wrong_state",
          message: `A contract that is ${contract.status} cannot take this step`,
        });
      if (!move.from.includes(contract.status)) throw wrongState();
      if (!this.steps(contract).includes(action))
        throw new ForbiddenException({ code: "forbidden", message: "You may not take this step" });
      // A contract goes out with its merge fields filled in, for good; one that cannot be filled in does not go out.
      const wording = action === "cancel" ? null : await this.merged(tx, contract);
      if (wording && (wording.unknown.length > 0 || wording.empty.length > 0)) {
        throw new ConflictException({
          code: "document_fields_unfilled",
          message: `The wording has merge fields that cannot be filled in: ${[...wording.unknown, ...wording.empty].join(", ")}`,
        });
      }
      const moved = await moveContract(tx, {
        id,
        from: move.from,
        to: move.to as "sent" | "signed" | "cancelled",
        userId: v.userId || null,
        ...detail,
        ...(wording ? { merged: wording.merged } : {}),
      });
      if (!moved) throw wrongState();
      return this.view(tx, await this.contract(tx, id));
    });
  }

  /** Marks the contract as sent to the client for signature. */
  @RequirePermissions("contracts.approve")
  @AuditEntity({ type: "contract" })
  @Post("contracts/:id/send")
  @HttpCode(200)
  @ApiZodResponse(200, contractView)
  send(@Param("id", idParam) id: string): Promise<ContractView> {
    return this.take(id, "send");
  }

  /** Records that the client has signed: who signed, and on which day (today unless given; never a day to come). */
  @RequirePermissions("contracts.approve")
  @AuditEntity({ type: "contract" })
  @Post("contracts/:id/sign")
  @HttpCode(200)
  @ApiZodBody(signContractSchema)
  @ApiZodResponse(200, contractView)
  async sign(
    @Param("id", idParam) id: string,
    @ZodBody(signContractSchema) body: z.infer<typeof signContractSchema>,
  ): Promise<ContractView> {
    const today = await this.tdb.run((tx) => this.today(tx));
    if (body.signedOn && body.signedOn > today) {
      throw new ConflictException({
        code: "signed_in_future",
        message: "The day of signing cannot be a day to come",
      });
    }
    return this.take(id, "sign", {
      signedByName: body.signedByName,
      // An earlier day is kept as that day's noon, which is the same day in every time zone a workspace is in.
      ...(body.signedOn && body.signedOn < today
        ? { signedAt: new Date(`${body.signedOn}T12:00:00.000Z`) }
        : {}),
    });
  }

  /** Cancels a contract that has not been signed, with the reason. Its quote can then get another contract. */
  @RequirePermissions("contracts.approve")
  @AuditEntity({ type: "contract" })
  @Post("contracts/:id/cancel")
  @HttpCode(200)
  @ApiZodBody(cancelContractSchema)
  @ApiZodResponse(200, contractView)
  cancel(
    @Param("id", idParam) id: string,
    @ZodBody(cancelContractSchema) body: z.infer<typeof cancelContractSchema>,
  ): Promise<ContractView> {
    return this.take(id, "cancel", { reason: body.reason });
  }

  /**
   * Releases the retention of a signed contract, at handover: what was held back on each of its invoices falls due
   * from now on. It is done once and not undone.
   */
  @RequirePermissions("contracts.approve")
  @AuditEntity({ type: "contract" })
  @Post("contracts/:id/release-retention")
  @HttpCode(200)
  @ApiZodResponse(200, contractView)
  async release(@Param("id", idParam) id: string): Promise<ContractView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.contract(tx, id);
      if (!(await releaseRetention(tx, { id, userId: v.userId || null }))) {
        throw new ConflictException({
          code: "nothing_to_release",
          message: "This contract holds no retention, or it was released already",
        });
      }
      return this.view(tx, await this.contract(tx, id));
    });
  }

  /** Removes a contract that never went out. */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "contract" })
  @Delete("contracts/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    let stale: string[] = [];
    const result = await this.tdb.run(async (tx) => {
      await this.contract(tx, id);
      if (!(await deleteContract(tx, id))) {
        throw new ConflictException({
          code: "contract_wrong_state",
          message: "Only a contract that has not gone out can be removed",
        });
      }
      // Its printed drafts go with it.
      stale = await deleteDocuments(tx, { kind: "contract", entityId: id });
      return { id };
    });
    await this.removeFiles(stale);
    return result;
  }

  private documentView(contract: ContractRow, document: DocumentRow): DocumentView {
    return {
      id: document.id,
      status: document.status,
      locale: document.locale as Locale,
      fileName: contractPdfFileName(contract.number, document.locale),
      bytes: document.bytes,
      pages: document.pages,
      sha256: document.sha256,
    };
  }

  /** The document of this contract with this id, if the caller can see the contract. */
  private async document(
    tx: TenantTx,
    id: string,
    documentId: string,
  ): Promise<{ contract: ContractRow; document: DocumentRow }> {
    const contract = await this.contract(tx, id);
    const document = await getDocument(tx, documentId);
    if (document?.kind !== "contract" || document.entityId !== id)
      throw new NotFoundException({ code: "not_found", message: "Document not found" });
    return { contract, document };
  }

  /**
   * Asks for the contract as a PDF, in a language. The worker prints it; this answers at once with where it
   * stands. Asking again while nothing has changed (the contract, the letterhead, the language) finds the same
   * document, and the same file once it is there. A contract that has not gone out is printed with "Draft" across
   * it and with its merge fields as far as they can be filled in.
   */
  @RequirePermissions("contracts.read")
  @AuditEntity({ type: "contract_document" })
  @Post("contracts/:id/pdf")
  @HttpCode(202)
  @ApiZodBody(pdfRequest)
  @ApiZodResponse(202, documentView, "Accepted")
  async requestPdf(
    @Param("id", idParam) id: string,
    @ZodBody(pdfRequest) body: z.infer<typeof pdfRequest>,
  ): Promise<DocumentView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const contract = await this.contract(tx, id);
      if (contract.status === "cancelled") {
        throw new ConflictException({
          code: "contract_cancelled",
          message: "A cancelled contract is not printed",
        });
      }
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { name: true, default_locale: true, region: true, timezone: true },
      });
      const locale = body.locale ?? LOCALES.find((l) => l === tenant?.default_locale) ?? "en";
      const [project] = await findProjects(tx, { id: contract.projectId });
      if (!project) throw new NotFoundException({ code: "not_found", message: "Contract not found" });
      const { letterhead, logo } = await readLetterhead(tx);
      // The document is the contract as it was signed; change orders agreed since are listed under it.
      const agreed = (await findChangeOrders(tx, { contractId: id })).filter(
        (order) => order.status === "signed" && order.signedAt,
      );
      const signedValue = valueAsSigned(contract, agreed);
      const input = contractDocumentInput({
        locale,
        workspaceName: tenant?.name ?? "",
        timezone: tenant?.timezone ?? "UTC",
        letterhead,
        logo,
        client: project.client,
        property: project.property,
        contract: { ...contract, value: signedValue, totalMinor: signedValue.totalMinor },
        sections: (await this.merged(tx, contract)).merged.sections,
        amountInWords: amountInWords(
          BigInt(signedValue.totalMinor),
          contract.currency,
          wordsSystemFor(locale, tenant?.region ?? ""),
        ),
        changes: {
          orders: agreed.map((order) => ({
            number: formatChangeOrderNumber(order.seq),
            title: order.title,
            signedAt: order.signedAt ?? order.createdAt,
            totalMinor: order.totalMinor,
          })),
          valueNowMinor: contract.totalMinor,
        },
      });
      const { document, queued } = await requestDocument(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        kind: "contract",
        entityId: id,
        locale,
        input: input as unknown as Record<string, unknown>,
        inputHash: hashStable(input),
      });
      if (queued) {
        try {
          // Inside the transaction: if the queue cannot take the job, nothing was asked for and it can be tried again.
          await this.queue.enqueue("document-pdf", { tenantId: v.tenantId, documentId: document.id });
        } catch {
          throw new ServiceUnavailableException({
            code: "queue_unavailable",
            message: "The PDF could not be started right now. Please try again in a moment.",
          });
        }
      }
      return this.documentView(contract, document);
    });
  }

  @RequirePermissions("contracts.read")
  @Get("contracts/:id/pdf/:documentId")
  @ApiZodResponse(200, documentView)
  async pdfState(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<DocumentView> {
    return this.tdb.run(async (tx) => {
      const { contract, document } = await this.document(tx, id, documentId);
      return this.documentView(contract, document);
    });
  }

  /** The PDF itself, checked against the checksum that was recorded when it was stored. */
  @RequirePermissions("contracts.read")
  @Get("contracts/:id/pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async pdfFile(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { contract, document } = await this.tdb.run((tx) => this.document(tx, id, documentId));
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
        deleteDocuments(tx, { kind: "contract", entityId: id, id: document.id }),
      );
      await this.removeFiles(stale);
      throw new NotFoundException({ code: "file_missing", message: "The PDF has to be made again" });
    }
    // Set only on success so that error responses keep the JSON content type of the common error shape.
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${this.documentView(contract, document).fileName}"`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /** The signed copy with this id, of this contract, if the caller can see the contract. */
  private async signedCopy(tx: TenantTx, id: string, fileId: string): Promise<AttachmentRow> {
    await this.contract(tx, id);
    const [copy] = await findAttachments(tx, { kind: "contract_signed_copy", entityId: id, id: fileId });
    if (!copy) throw new NotFoundException({ code: "not_found", message: "File not found" });
    return copy;
  }

  /**
   * Attaches the signed copy of a signed contract: a PDF, or a photograph of a page as JPEG or PNG. The file is
   * the body of the request as it is; its name comes in the `X-File-Name` header (percent-encoded). What the file
   * is, is read from its first bytes, not from its name or its content type. Kept with its SHA-256 and with who
   * attached it and when: that row is the trail of a contract signed outside the app (PRD M9).
   */
  @RequirePermissions("contracts.approve")
  // The audit event keeps the contract as it stands afterwards, with every file's name and checksum.
  @AuditEntity({ type: "contract_signed_copy", captureResult: true })
  @Post("contracts/:id/signed-copies")
  @ApiZodResponse(201, contractView, "Created")
  async attach(
    @Param("id", idParam) id: string,
    @Body() body: unknown,
    @Headers("x-file-name") rawName: string | undefined,
  ): Promise<ContractView> {
    const v = this.viewer();
    if (!Buffer.isBuffer(body) || body.length === 0)
      throw new BadRequestException({
        code: "file_missing",
        message: "Send the file as the body of the request",
      });
    const type = sniffUploadType(body);
    if (!type) {
      throw new BadRequestException({
        code: "file_kind",
        message: "The file is not a PDF, a JPEG or a PNG",
      });
    }
    let typed = "";
    try {
      typed = decodeURIComponent(rawName ?? "");
    } catch {
      typed = "";
    }
    const fileId = randomUUID();
    const key = attachmentKey(v.tenantId, "contract_signed_copy", id, fileId, type);
    const allowed = await this.tdb.run(async (tx) => {
      const contract = await this.contract(tx, id);
      if (contract.status !== "signed") {
        throw new ConflictException({
          code: "contract_not_signed",
          message: "A signed copy is attached to a contract that is signed",
        });
      }
      return (
        (await findAttachments(tx, { kind: "contract_signed_copy", entityId: id })).length < ATTACHMENTS_MAX
      );
    });
    const tooMany = (): ConflictException =>
      new ConflictException({
        code: "too_many_files",
        message: `A contract carries at most ${String(ATTACHMENTS_MAX)} files`,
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
        const added = await addAttachment(tx, {
          id: fileId,
          tenantId: v.tenantId,
          userId: v.userId || null,
          kind: "contract_signed_copy",
          entityId: id,
          fileName: safeFileName(typed, type),
          contentType: type,
          bytes: body.length,
          sha256: createHash("sha256").update(body).digest("hex"),
          objectKey: key,
          max: ATTACHMENTS_MAX,
        });
        if (!added) throw tooMany();
        return this.view(tx, await this.contract(tx, id));
      });
    } catch (err) {
      await this.removeFiles([key]);
      throw err;
    }
  }

  /** A signed copy as it was attached, checked against the checksum that was recorded then. */
  @RequirePermissions("contracts.read")
  @Get("contracts/:id/signed-copies/:fileId/file")
  @ApiProduces(...UPLOAD_TYPES)
  @ApiResponse({ status: 200, description: "The file" })
  async signedCopyFile(
    @Param("id", idParam) id: string,
    @Param("fileId", idParam) fileId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const copy = await this.tdb.run((tx) => this.signedCopy(tx, id, fileId));
    const file = await this.storage.get(copy.objectKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The file cannot be read right now. Please try again in a moment.",
      });
    });
    // Evidence is never quietly replaced: a file that is gone or changed is reported, and its row stays.
    if (!file || createHash("sha256").update(file.body).digest("hex") !== copy.sha256)
      throw new ConflictException({
        code: "file_damaged",
        message: "The stored file is missing or has changed",
      });
    res.setHeader("Content-Type", copy.contentType);
    // The name is plain text by now; the encoded form carries letters outside ASCII.
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${copy.fileName.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(copy.fileName)}`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /** Removes a signed copy that was attached by mistake. The audit log keeps that it was there. */
  @RequirePermissions("contracts.approve")
  // The audit event keeps the contract as it stands afterwards, with every file's name and checksum.
  @AuditEntity({ type: "contract_signed_copy", captureResult: true })
  @Delete("contracts/:id/signed-copies/:fileId")
  @HttpCode(200)
  @ApiZodResponse(200, contractView)
  async detach(
    @Param("id", idParam) id: string,
    @Param("fileId", idParam) fileId: string,
  ): Promise<ContractView> {
    const { view, stale } = await this.tdb.run(async (tx) => {
      await this.signedCopy(tx, id, fileId);
      const stale = await deleteAttachment(tx, { kind: "contract_signed_copy", entityId: id, id: fileId });
      return { view: await this.view(tx, await this.contract(tx, id)), stale };
    });
    if (stale) await this.removeFiles([stale]);
    return view;
  }
}
