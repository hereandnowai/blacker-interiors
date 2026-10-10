import {
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  cancelContractSchema,
  CONTRACT_ACTIONS,
  CONTRACT_STATUSES,
  CONTRACT_TRANSITIONS,
  contractDocumentSchema,
  contractScheduleSchema,
  contractValueSchema,
  createContractSchema,
  DEFAULT_CONTRACT_PREFIX,
  formatContractNumber,
  MERGE_FIELDS,
  mergeDocument,
  signContractSchema,
  updateContractSchema,
  type ContractAction,
  type ContractDocumentContent,
  type Merged,
  type MergeValues,
} from "@designos/config";
import {
  createContract,
  deleteContract,
  findContracts,
  findContractTemplates,
  findProjects,
  findQuotes,
  getQuoteVersion,
  listQuoteVersions,
  moveContract,
  nextContractSequence,
  updateContract,
  type ContractRow,
  type TenantTx,
} from "@designos/db";
import { INTL_TAG, LOCALES } from "@designos/i18n/locales";
import { formatMoney } from "@designos/i18n/money";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { compute } from "../quotes/quote-model.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { scheduleFromQuote, valueFromQuote } from "./contract-model.js";

const idParam = new ZodValidationPipe(z.uuid());

/** The steps of a contract's life, plus changing and removing one that has not gone out. */
const STEPS = [...CONTRACT_ACTIONS, "edit", "delete"] as const;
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
  }),
});
type ContractView = z.infer<typeof contractView>;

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
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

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
    const people = [
      contract.createdBy,
      contract.sentBy,
      contract.signedRecordedBy,
      contract.cancelledBy,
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
        DEFAULT_CONTRACT_PREFIX,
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

  /** Removes a contract that never went out. */
  @RequirePermissions("contracts.write")
  @AuditEntity({ type: "contract" })
  @Delete("contracts/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.contract(tx, id);
      if (!(await deleteContract(tx, id))) {
        throw new ConflictException({
          code: "contract_wrong_state",
          message: "Only a contract that has not gone out can be removed",
        });
      }
      return { id };
    });
  }
}
