import {
  BadRequestException,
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
  Query,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  createQuoteSchema,
  createQuoteTemplateSchema,
  quoteTemplateContentSchema,
  renameQuoteTemplateSchema,
  type QuoteTemplateContent,
  DEFAULT_DISCOUNT_LIMITS,
  DEFAULT_MARGIN_LIMITS,
  DEFAULT_QUOTE_PREFIX,
  DEFAULT_VALIDITY_DAYS,
  discountLimitFor,
  discountLimitsSchema,
  EDITABLE_QUOTE_STATUSES,
  formatQuoteNumber,
  MEASURES,
  QUOTE_ACTIONS,
  QUOTE_LINE_KINDS,
  QUOTE_ROUNDINGS,
  QUOTE_STATUSES,
  QUOTE_TRANSITIONS,
  quoteContentSchema,
  quoteDiscountSchema,
  quoteSettingsSchema,
  quoteStepSchema,
  REVISABLE_QUOTE_STATUSES,
  withinDiscountLimit,
  type QuoteAction,
  QUOTE_LIMITS,
  type QuoteContent,
  type QuoteSettings,
} from "@designos/config";
import {
  copyQuoteVersion,
  getQuoteDocument,
  quoteDocumentKeys,
  requestQuoteDocument,
  type QuoteDocumentRow,
  createQuote,
  createQuoteTemplate,
  deleteQuoteTemplate,
  getQuoteTemplate,
  listQuoteTemplates,
  renameQuoteTemplate,
  type QuoteTemplateRow,
  deleteQuote,
  deleteQuoteVersion,
  findContracts,
  findDesigns,
  findProjects,
  findQuotes,
  getQuoteVersion,
  listQuoteVersions,
  moveQuoteVersion,
  nextQuoteSequence,
  notifyQuoteApprovalRequested,
  notifyQuoteDecided,
  ratesOn,
  saveQuoteVersion,
  supersedeIssuedVersions,
  type QuoteRow,
  type QuoteVersionRow,
  type QuoteVersionSummary,
  type TenantTx,
} from "@designos/db";
import type { TaxContext } from "@designos/calc";
import { LOCALES, type Locale } from "@designos/i18n/locales";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import type { ObjectStore } from "@designos/integrations-storage";
import { createHash } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import type { JobQueue } from "../imports/job-queue.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { JOB_QUEUE, STORAGE } from "../tokens.js";
import { diffVersions } from "./quote-diff.js";
import { documentInput, hashInput, pdfFileName } from "./quote-pdf.js";
import {
  asLengthUnit,
  compute,
  contentFromDesign,
  contentFromTemplate,
  isComplete,
  templateFromVersion,
  QuoteContentError,
  taxContextFromProfile,
  toHeader,
  toStored,
  toView,
  type CatalogueForEstimate,
  type WarningSettings,
} from "./quote-model.js";

const idParam = new ZodValidationPipe(z.uuid());

export const NUMBER_PREFIX_KEY = "quotes.number_prefix";
export const MARGIN_LIMITS_KEY = "quotes.margin_limits";
export const DISCOUNT_LIMITS_KEY = "quotes.discount_limits";
export const VALIDITY_DAYS_KEY = "quotes.validity_days";

const minor = z.number().int();
/** The steps of a version's life, plus starting the next version and discarding a draft one. */
const STEPS = [...QUOTE_ACTIONS, "revise", "discard"] as const;
type Step = (typeof STEPS)[number];
const discount = quoteDiscountSchema.nullable();
const at = z.object({ section: z.number().int(), line: z.number().int() }).nullable();

const lineView = z.object({
  id: z.uuid(),
  /** Stays the same when the quote is saved again and in later versions; sent back when saving. */
  lineage: z.uuid(),
  serial: z.number().int().nullable(),
  description: z.string(),
  kind: z.enum(QUOTE_LINE_KINDS),
  /** Measurements in the quote's unit of length. */
  width: z.string().nullable(),
  height: z.string().nullable(),
  depth: z.string().nullable(),
  measure: z.enum(MEASURES).nullable(),
  /** The quantity as typed: a count, or one stated in place of the measured one. */
  statedQuantity: z.string().nullable(),
  unit: z.string().nullable(),
  /** Major units of the quote's currency, with all its decimals. */
  rate: z.string().nullable(),
  lumpSum: z.string().nullable(),
  formula: z.string().nullable(),
  discount,
  taxCode: z.string().nullable(),
  catalogItemId: z.uuid().nullable(),
  // Worked out by the engine:
  measuredQuantity: z.string().nullable(),
  quantity: z.string().nullable(),
  grossMinor: minor,
  discountMinor: minor,
  amountMinor: minor,
  taxRate: z.string().nullable(),
  /** What the line still lacks before it can be worked out (a draft only); its amounts are zero until then. */
  missing: z.enum(["measurements", "quantity", "rate", "amount", "formula"]).nullable(),
});

const versionView = z.object({
  versionId: z.uuid(),
  versionNo: z.number().int(),
  status: z.enum(QUOTE_STATUSES),
  currency: z.string().length(3),
  lengthUnit: z.string(),
  areaUnit: z.string(),
  issueDate: z.iso.date().nullable(),
  validUntil: z.iso.date().nullable(),
  reference: z.string().nullable(),
  planReference: z.string().nullable(),
  notes: z.string().nullable(),
  rounding: z.enum(QUOTE_ROUNDINGS),
  quantityPrecision: z.number().int(),
  taxContext: z.record(z.string(), z.unknown()),
  discount,
  placeOfSupply: z.string().nullable(),
  schedule: z.array(z.object({ label: z.string(), percent: z.string(), amountMinor: minor })),
  terms: z.array(z.object({ heading: z.string(), items: z.array(z.string()) })),
  materials: z.array(z.object({ label: z.string(), value: z.string() })),
  sections: z.array(
    z.object({
      id: z.uuid(),
      lineage: z.uuid(),
      serial: z.number().int().nullable(),
      title: z.string(),
      discount,
      discountMinor: minor,
      subtotalMinor: minor,
      lines: z.array(lineView),
    }),
  ),
  totals: z.object({
    grossMinor: minor,
    discountMinor: minor,
    discountPercent: z.string(),
    /** After discounts and before tax, as typed; and as it is quoted after rounding. */
    totalMinor: minor,
    roundedMinor: minor,
    roundingDifferenceMinor: minor,
    /** With tax when tax is added on top; and after rounding. */
    payableMinor: minor,
    payableRoundedMinor: minor,
    payableRoundingDifferenceMinor: minor,
  }),
  tax: z
    .object({
      regime: z.string(),
      beta: z.boolean(),
      pricesIncludeTax: z.boolean(),
      taxableMinor: minor,
      taxMinor: minor,
      groups: z.array(
        z.object({
          rate: z.string(),
          taxableMinor: minor,
          taxMinor: minor,
          components: z.array(z.object({ name: z.string(), rate: z.string(), amountMinor: minor })),
        }),
      ),
    })
    .nullable(),
  /** Probable mistakes, each with the line it is about (`at`) when it is about one. */
  warnings: z.array(z.object({ code: z.string(), at }).loose()),
});

const quoteView = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string().nullable(),
  projectId: z.uuid(),
  /** The workspace's time zone, for showing when things happened. */
  timezone: z.string(),
  /** True while the version shown may still be changed, and the caller may change quotes. */
  editable: z.boolean(),
  /** What is payable, in words, the way the workspace writes amounts (lakh and crore, million, or Arabic). */
  amountInWords: z.string(),
  /** The words the term warnings look for on top of the engine's own, so that the editor's preview finds the same. */
  warningKeywords: z.array(z.string()),
  /** Every version of the quote in short, newest first. */
  versions: z.array(
    z.object({
      versionNo: z.number().int(),
      status: z.enum(QUOTE_STATUSES),
      issueDate: z.iso.date().nullable(),
      validUntil: z.iso.date().nullable(),
      payableMinor: minor,
      updatedAt: z.iso.datetime(),
    }),
  ),
  /** What the caller may do to the version shown, now. */
  actions: z.array(z.enum(STEPS)),
  /** All discounts of the version in percent of the quote before discounts, against what the caller may give. */
  approval: z.object({
    discountPercent: z.string(),
    /** Null: no limit. */
    limitPercent: z.string().nullable(),
    needed: z.boolean(),
  }),
  /** Who moved the version along and when; names as the workspace knows them. */
  history: z.object({
    submittedAt: z.iso.datetime().nullable(),
    submittedBy: z.string().nullable(),
    decidedAt: z.iso.datetime().nullable(),
    decidedBy: z.string().nullable(),
    decisionNote: z.string().nullable(),
    issuedAt: z.iso.datetime().nullable(),
    issuedBy: z.string().nullable(),
    closedAt: z.iso.datetime().nullable(),
    closedBy: z.string().nullable(),
    closeNote: z.string().nullable(),
  }),
  version: versionView,
});

const quoteSummary = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string().nullable(),
  projectId: z.uuid(),
  createdAt: z.iso.datetime(),
  latest: z.object({
    versionNo: z.number().int(),
    status: z.enum(QUOTE_STATUSES),
    currency: z.string().length(3),
    totalMinor: minor,
    payableMinor: minor,
    warningCount: z.number().int(),
    issueDate: z.iso.date().nullable(),
    validUntil: z.iso.date().nullable(),
    updatedAt: z.iso.datetime(),
  }),
});
const quoteList = z.object({ items: z.array(quoteSummary) });
const versionQuery = z.object({ version: z.coerce.number().int().min(1).max(9999).optional() });

/** Which version to print, and in which language (the workspace's own unless given). */
const pdfRequest = z
  .object({ version: z.number().int().min(1).max(9999), locale: z.enum(LOCALES).optional() })
  .strict();
const documentView = z.object({
  id: z.uuid(),
  /** `pending` while the worker is printing it, `ready` when the file can be fetched, `failed` when it could not be made. */
  status: z.enum(["pending", "ready", "failed"]),
  locale: z.enum(LOCALES),
  versionNo: z.number().int(),
  /** The name the downloaded file gets. */
  fileName: z.string(),
  bytes: z.number().int().nullable(),
  pages: z.number().int().nullable(),
  sha256: z.string().nullable(),
});
type DocumentView = z.infer<typeof documentView>;

const templateSummary = z.object({
  id: z.uuid(),
  name: z.string(),
  /** How much it holds: rooms, lines, milestones, groups of terms, rows of materials. */
  sections: z.number().int(),
  lines: z.number().int(),
  milestones: z.number().int(),
  terms: z.number().int(),
  materials: z.number().int(),
  updatedAt: z.iso.datetime(),
});
const templateList = z.object({ items: z.array(templateSummary) });
const templateView = z.object({ id: z.uuid(), name: z.string(), content: quoteTemplateContentSchema });
/** The day whose catalogue rates the template's lines should carry; the workspace's today unless given. */
const templateQuery = z.object({ on: z.iso.date().optional() });
const toTemplateSummary = (t: QuoteTemplateRow): z.infer<typeof templateSummary> => ({
  ...t,
  updatedAt: t.updatedAt.toISOString(),
});
const versionNumber = z.coerce.number().int().min(1).max(9999);
const compareQuery = z.object({ from: versionNumber, to: versionNumber });
const pairOf = <T extends z.ZodType>(value: T) =>
  z.object({ before: value.nullable(), after: value.nullable() });
const change = z.enum(["same", "changed", "added", "removed"]);
const comparison = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string().nullable(),
  projectId: z.uuid(),
  currency: z.string().length(3),
  from: z.object({ versionNo: z.number().int(), status: z.enum(QUOTE_STATUSES) }),
  to: z.object({ versionNo: z.number().int(), status: z.enum(QUOTE_STATUSES) }),
  /** The header fields that differ, by name. */
  header: z.array(
    z.object({ field: z.string(), before: z.string().nullable(), after: z.string().nullable() }),
  ),
  sections: z.array(
    z.object({
      change,
      title: pairOf(z.string()),
      subtotalMinor: pairOf(minor),
      lines: z.array(
        z.object({
          change,
          description: pairOf(z.string()),
          quantity: pairOf(z.string()),
          unit: pairOf(z.string()),
          rate: pairOf(z.string()),
          amountMinor: pairOf(minor),
          /** The typed fields that differ, by name. */
          fields: z.array(z.string()),
        }),
      ),
    }),
  ),
  totals: z.object({
    grossMinor: pairOf(minor),
    discountMinor: pairOf(minor),
    totalMinor: pairOf(minor),
    taxMinor: pairOf(minor),
    payableMinor: pairOf(minor),
  }),
  schedule: z.boolean(),
  terms: z.boolean(),
  materials: z.boolean(),
});

type QuoteView = z.infer<typeof quoteView>;

const toSummary = (q: QuoteRow): z.infer<typeof quoteSummary> => ({
  id: q.id,
  number: q.number,
  title: q.title,
  projectId: q.projectId,
  createdAt: q.createdAt.toISOString(),
  latest: {
    versionNo: q.latest.versionNo,
    status: q.latest.status,
    currency: q.latest.currency,
    totalMinor: q.latest.totalMinor,
    payableMinor: q.latest.payableMinor,
    warningCount: q.latest.warningCount,
    issueDate: q.latest.issueDate,
    validUntil: q.latest.validUntil,
    updatedAt: q.latest.updatedAt.toISOString(),
  },
});

const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Quotes (PRD M8, Phase 2 S5). A quote is reached through its project: whoever may see the project and has
 * `quotes.read` sees its quotes; `quotes.write` changes a draft. Every figure in a response is worked out by
 * `packages/calc` from what is stored; this controller never adds, multiplies or rounds money itself. Margin
 * warnings, which reveal costs, go only to those who may see costs. Every mutation is audited by the interceptor.
 */
@ApiTags("quotes")
@Controller()
export class QuotesController {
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
      canWrite: has("quotes.write"),
      canApprove: has("quotes.approve"),
      roleKey: ctx.roleKey,
      seesCosts: has("catalog.manage") || has("quotes.approve"),
    };
  }

  /** The project, if the caller can see it; otherwise "not found", as for the project itself. */
  private async project(tx: TenantTx, projectId: string): Promise<void> {
    const v = this.viewer();
    const [project] = await findProjects(tx, {
      id: projectId,
      ...(v.seesAllProjects ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw new NotFoundException({ code: "not_found", message: "Project not found" });
  }

  private async quote(tx: TenantTx, id: string): Promise<QuoteRow> {
    const [quote] = await findQuotes(tx, { id });
    if (!quote) throw new NotFoundException({ code: "not_found", message: "Quote not found" });
    try {
      await this.project(tx, quote.projectId);
    } catch {
      throw new NotFoundException({ code: "not_found", message: "Quote not found" });
    }
    return quote;
  }

  /** The workspace's quote settings, each falling back to its default while nobody has set it. */
  private async settings(tx: TenantTx): Promise<QuoteSettings> {
    const rows = await tx.tenant_settings.findMany({
      where: { key: { in: [NUMBER_PREFIX_KEY, MARGIN_LIMITS_KEY, DISCOUNT_LIMITS_KEY, VALIDITY_DAYS_KEY] } },
      select: { key: true, value: true },
    });
    const value = (key: string): unknown => rows.find((row) => row.key === key)?.value;
    const shape = quoteSettingsSchema.shape;
    const prefix = shape.numberPrefix.safeParse(value(NUMBER_PREFIX_KEY));
    const validity = shape.validityDays.safeParse(value(VALIDITY_DAYS_KEY));
    const margins = shape.marginLimits.safeParse(value(MARGIN_LIMITS_KEY));
    const discounts = discountLimitsSchema.safeParse(value(DISCOUNT_LIMITS_KEY));
    return {
      numberPrefix: prefix.success ? prefix.data : DEFAULT_QUOTE_PREFIX,
      validityDays: validity.success ? validity.data : DEFAULT_VALIDITY_DAYS,
      discountLimits: discounts.success ? discounts.data : DEFAULT_DISCOUNT_LIMITS,
      marginLimits: margins.success ? margins.data : DEFAULT_MARGIN_LIMITS,
    };
  }

  /** The words the warnings look for on top of the defaults: the tags of the workspace's catalogue. */
  private async warningSettings(tx: TenantTx, withMargins: boolean): Promise<WarningSettings> {
    const tags = await tx.$queryRaw<{ tag: string }[]>`
      SELECT DISTINCT unnest(tags) AS tag FROM app.catalog_items WHERE active LIMIT 200`;
    const margins = withMargins ? (await this.settings(tx)).marginLimits : null;
    return {
      keywords: tags.map((t) => t.tag),
      ...(margins ? { lineMarginPercent: margins.line, quoteMarginPercent: margins.quote } : {}),
    };
  }

  private async view(tx: TenantTx, quote: QuoteRow, version: QuoteVersionRow): Promise<QuoteView> {
    const v = this.viewer();
    const settings = await this.warningSettings(tx, v.seesCosts);
    const computed = compute(version, settings);
    const tenant = await tx.tenants.findUnique({
      where: { id: v.tenantId },
      select: { default_locale: true, region: true, timezone: true },
    });
    const versions = await listQuoteVersions(tx, quote.id);
    const limit = discountLimitFor(v, (await this.settings(tx)).discountLimits);
    const discountPercent = computed.result.discountPercent;
    const people = [version.submittedBy, version.decidedBy, version.issuedBy, version.closedBy].filter(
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
    const iso = (at: Date | null): string | null => at?.toISOString() ?? null;
    return {
      id: quote.id,
      number: quote.number,
      title: quote.title,
      projectId: quote.projectId,
      timezone: tenant?.timezone ?? "UTC",
      versions: versions.map((x) => ({
        versionNo: x.versionNo,
        status: x.status,
        issueDate: x.issueDate,
        validUntil: x.validUntil,
        payableMinor: x.payableMinor,
        updatedAt: x.updatedAt.toISOString(),
      })),
      actions: this.steps(version, versions, discountPercent, limit, isComplete(computed)),
      approval: {
        discountPercent,
        limitPercent: limit,
        needed: !withinDiscountLimit(discountPercent, limit),
      },
      history: {
        submittedAt: iso(version.submittedAt),
        submittedBy: name(version.submittedBy),
        decidedAt: iso(version.decidedAt),
        decidedBy: name(version.decidedBy),
        decisionNote: version.decisionNote,
        issuedAt: iso(version.issuedAt),
        issuedBy: name(version.issuedBy),
        closedAt: iso(version.closedAt),
        closedBy: name(version.closedBy),
        closeNote: version.closeNote,
      },
      editable: v.canWrite && EDITABLE_QUOTE_STATUSES.includes(version.status),
      amountInWords: amountInWords(
        computed.result.payableRounded.minor,
        version.currency,
        wordsSystemFor(tenant?.default_locale ?? "en", tenant?.region ?? ""),
      ),
      warningKeywords: [...(settings.keywords ?? [])],
      version: toView(version, computed),
    };
  }

  /**
   * What the caller may do to a version now. Only the newest version is issued, sent for approval or copied; an
   * issued one can be accepted or declined even while a newer draft is being written.
   */
  private steps(
    version: Pick<QuoteVersionRow, "versionNo" | "status" | "sections">,
    versions: QuoteVersionSummary[],
    discountPercent: string,
    /** The caller's own discount limit; null is no limit. */
    limit: string | null,
    /** False while a line cannot be worked out yet: such a quote does not go out. */
    complete: boolean,
  ): Step[] {
    const v = this.viewer();
    const newest = versions[0]?.versionNo === version.versionNo;
    const hasLines = complete && version.sections.some((s) => s.lines.length > 0);
    const within = withinDiscountLimit(discountPercent, limit);
    const steps = new Set<Step>();
    if (v.canWrite) {
      if (version.status === "draft" && newest) {
        if (hasLines) steps.add(within ? "issue" : "submit");
        if (version.versionNo > 1) steps.add("discard");
      }
      if (version.status === "pending_approval") steps.add("return");
      if (version.status === "approved") {
        steps.add("issue");
        steps.add("return");
      }
      if (version.status === "issued") {
        steps.add("accept");
        steps.add("decline");
      }
      if (newest && REVISABLE_QUOTE_STATUSES.includes(version.status)) steps.add("revise");
    }
    if (v.canApprove && version.status === "pending_approval") {
      if (within) steps.add("approve");
      steps.add("return");
    }
    return STEPS.filter((step) => steps.has(step));
  }

  private refuse(err: QuoteContentError): never {
    throw new BadRequestException({
      code: "quote_invalid",
      message: err.message,
      details: { problem: err.code, ...err.at },
    });
  }

  /** What the workspace has set about its quotes: number prefix, validity, discount limits and margin limits. */
  @RequirePermissions("tenant.settings.read")
  @Get("quote-settings")
  @ApiZodResponse(200, quoteSettingsSchema)
  quoteSettings(): Promise<QuoteSettings> {
    return this.tdb.run((tx) => this.settings(tx));
  }

  /** Replaces the quote settings as a whole. Quotes already started keep their number and their dates. */
  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "quote_settings", captureResult: true })
  @Put("quote-settings")
  @ApiZodBody(quoteSettingsSchema)
  @ApiZodResponse(200, quoteSettingsSchema)
  async saveQuoteSettings(@ZodBody(quoteSettingsSchema) body: QuoteSettings): Promise<QuoteSettings> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const values: [string, string | number | Record<string, string>][] = [
        [NUMBER_PREFIX_KEY, body.numberPrefix],
        [VALIDITY_DAYS_KEY, body.validityDays],
        [DISCOUNT_LIMITS_KEY, body.discountLimits],
        [MARGIN_LIMITS_KEY, body.marginLimits],
      ];
      for (const [key, value] of values) {
        await tx.tenant_settings.upsert({
          where: { tenant_id_key: { tenant_id: v.tenantId, key } },
          update: { value },
          create: { tenant_id: v.tenantId, key, value, created_by: v.userId || null },
          select: { id: true },
        });
      }
      return this.settings(tx);
    });
  }

  @RequirePermissions("quotes.read")
  @Get("projects/:id/quotes")
  @ApiZodResponse(200, quoteList)
  async list(@Param("id", idParam) projectId: string): Promise<z.infer<typeof quoteList>> {
    return this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      return { items: (await findQuotes(tx, { projectId })).map(toSummary) };
    });
  }

  /** Starts a quote on a project: a number, an empty draft, today's date, and the workspace's tax and units. */
  @RequirePermissions("quotes.write")
  @AuditEntity({ type: "quote" })
  @Post("projects/:id/quotes")
  @ApiZodBody(createQuoteSchema)
  @ApiZodResponse(201, quoteView, "Created")
  async create(
    @Param("id", idParam) projectId: string,
    @ZodBody(createQuoteSchema) body: z.infer<typeof createQuoteSchema>,
  ): Promise<QuoteView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.project(tx, projectId);
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: {
          base_currency: true,
          length_unit: true,
          area_unit: true,
          timezone: true,
          region: true,
          tax_profile: true,
        },
      });
      if (!tenant) throw new NotFoundException({ code: "not_found", message: "Tenant not found" });
      // "Today" is the workspace's day, not the server's.
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant.timezone }).format(new Date());
      const { numberPrefix: prefix, validityDays } = await this.settings(tx);
      const year = Number(today.slice(0, 4));
      const number = formatQuoteNumber(prefix, year, await nextQuoteSequence(tx, v.tenantId, year));
      const tax = taxContextFromProfile((tenant.tax_profile ?? {}) as Record<string, unknown>, null);
      const made = await createQuote(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        projectId,
        number,
        title: body.title ?? null,
        currency: tenant.base_currency.trim(),
        lengthUnit: tenant.length_unit,
        areaUnit: tenant.area_unit,
        header: {
          issueDate: today,
          validUntil: addDays(today, validityDays),
          // India rounds a bill to the rupee; elsewhere the minor unit is kept.
          rounding: tenant.region.trim().toUpperCase() === "IN" ? "unit" : "none",
          tax: { ...tax },
          discount: null,
          schedule: [],
          terms: [],
          materials: [],
          reference: null,
          planReference: null,
          notes: null,
        },
      });
      let version = await getQuoteVersion(tx, { quoteId: made.quoteId });
      if (!version) throw new Error("Created quote is not readable");
      if (body.templateId) {
        // The template is copied in: its rooms and items, schedule, terms and materials, at today's rates.
        const template = await this.template(tx, body.templateId, today, version.currency);
        await this.store(tx, version, {
          title: body.title ?? null,
          issueDate: version.issueDate,
          validUntil: version.validUntil,
          rounding: version.rounding,
          ...template.content,
        });
        version = await getQuoteVersion(tx, { quoteId: made.quoteId });
        if (!version) throw new Error("Created quote is not readable");
      }
      if (body.designId) {
        // The first estimate of a design: its rooms as sections, what goes into them as lines at today's rates.
        const sections = await this.estimate(tx, projectId, body.designId, today, version);
        await this.store(tx, version, {
          title: body.title ?? sections.title,
          issueDate: version.issueDate,
          validUntil: version.validUntil,
          rounding: version.rounding,
          schedule: [],
          terms: [],
          materials: [],
          sections: sections.sections,
        });
        version = await getQuoteVersion(tx, { quoteId: made.quoteId });
        if (!version) throw new Error("Created quote is not readable");
      }
      return this.view(tx, await this.quote(tx, made.quoteId), version);
    });
  }

  /**
   * A design of the project as the sections of its first estimate. The design must be one the caller may see; if
   * it stands on a floor plan, a person must have checked that plan (ADR-0005: what nobody verified feeds no
   * estimate); and something must go into at least one room.
   */
  private async estimate(
    tx: TenantTx,
    projectId: string,
    designId: string,
    on: string,
    version: { currency: string; lengthUnit: string },
  ): Promise<{ title: string; sections: QuoteContent["sections"] }> {
    const ctx = requestContext.require();
    const [design] = ctx.permissions?.has("designs.read") ? await findDesigns(tx, { id: designId }) : [];
    if (design?.projectId !== projectId)
      throw new BadRequestException({ code: "no_such_design", message: "That design is not this project's" });
    if (design.floorPlanId && design.floorPlanStatus !== "verified")
      throw new ConflictException({
        code: "plan_not_verified",
        message: "The design's floor plan has not been checked by a person yet",
      });
    const itemIds = [
      ...new Set(
        design.rooms.flatMap((r) => r.items.flatMap((i) => (i.catalogItemId ? [i.catalogItemId] : []))),
      ),
    ];
    const items =
      itemIds.length === 0
        ? []
        : await tx.catalog_items.findMany({
            where: { id: { in: itemIds } },
            select: { id: true, pricing: true, unit: true, measure: true, formula: true, tax_code: true },
          });
    const rates =
      itemIds.length > 0 ? await ratesOn(tx, { currency: version.currency, on, withCost: false }) : [];
    const sections = contentFromDesign(design, {
      currency: version.currency,
      lengthUnit: asLengthUnit(version.lengthUnit),
      rates: new Map(rates.map((rate) => [rate.itemId, rate.sellMinor])),
      items: new Map(
        items.map((item) => [
          item.id,
          {
            pricing: item.pricing as CatalogueForEstimate["pricing"],
            unit: item.unit,
            measure: item.measure,
            formula: item.formula,
            taxCode: item.tax_code,
          },
        ]),
      ),
      limits: QUOTE_LIMITS,
    });
    if (sections.length === 0)
      throw new ConflictException({
        code: "design_nothing_to_estimate",
        message: "Nothing goes into any room of the design yet",
      });
    return { title: design.name, sections };
  }

  @RequirePermissions("quotes.read")
  @Get("quotes/:id")
  @ApiZodResponse(200, quoteView)
  async get(
    @Param("id", idParam) id: string,
    @Query(new ZodValidationPipe(versionQuery)) q: z.infer<typeof versionQuery>,
  ): Promise<QuoteView> {
    return this.tdb.run(async (tx) => {
      const quote = await this.quote(tx, id);
      const version = await getQuoteVersion(tx, {
        quoteId: id,
        ...(q.version === undefined ? {} : { versionNo: q.version }),
      });
      if (!version) throw new NotFoundException({ code: "not_found", message: "Version not found" });
      return this.view(tx, quote, version);
    });
  }

  /**
   * Saves the content of the newest version as a whole, which must still be a draft. The figures are worked out
   * from what was sent; something typed wrongly refuses the save and says which line. A line that is not complete
   * yet is kept: it counts for nothing, is listed, and keeps the quote from going out.
   */
  @RequirePermissions("quotes.write")
  @AuditEntity({ type: "quote" })
  @Put("quotes/:id")
  @ApiZodBody(quoteContentSchema)
  @ApiZodResponse(200, quoteView)
  async save(
    @Param("id", idParam) id: string,
    @ZodBody(quoteContentSchema) body: QuoteContent,
  ): Promise<QuoteView> {
    return this.tdb.run(async (tx) => {
      const quote = await this.quote(tx, id);
      const current = await getQuoteVersion(tx, { quoteId: id });
      if (!current) throw new Error("A quote without a version");
      if (!EDITABLE_QUOTE_STATUSES.includes(current.status)) {
        throw new ConflictException({
          code: "quote_not_editable",
          message: "This version can no longer be changed; start a new version",
        });
      }
      await this.store(tx, current, body);
      const saved = await getQuoteVersion(tx, { quoteId: id });
      if (!saved) throw new Error("Saved quote is not readable");
      return this.view(tx, await this.quote(tx, quote.id), saved);
    });
  }

  /**
   * Works a draft's content out and keeps it: checks the catalogue items it names, takes what each costs on the
   * quote's date for the margin checks, and stores the document with its totals. A document the engine cannot work
   * out is refused with the line it is about; a line that is only unfinished is kept and counts for nothing.
   */
  private async store(tx: TenantTx, current: QuoteVersionRow, body: QuoteContent): Promise<void> {
    const v = this.viewer();
    // The catalogue items the lines name must be this workspace's; what each costs is kept for margin checks.
    const itemIds = [
      ...new Set(body.sections.flatMap((s) => s.lines.map((l) => l.catalogItemId)).filter((x) => x != null)),
    ];
    const known = new Set(
      (await tx.catalog_items.findMany({ where: { id: { in: itemIds } }, select: { id: true } })).map(
        (i) => i.id,
      ),
    );
    body.sections.forEach((section, s) => {
      section.lines.forEach((line, l) => {
        if (line.catalogItemId && !known.has(line.catalogItemId)) {
          this.refuse(
            new QuoteContentError(
              "unknown_item",
              { section: s, line: l, field: "catalogItemId" },
              "This catalogue item does not exist",
            ),
          );
        }
      });
    });
    const today = await this.today(tx);
    const rates =
      itemIds.length > 0
        ? await ratesOn(tx, { currency: current.currency, on: body.issueDate ?? today, withCost: true })
        : [];
    const costs = new Map(rates.filter((r) => r.costMinor !== null).map((r) => [r.itemId, r.costMinor ?? 0]));

    // The tax context stays the one the quote was started with; only the place of supply follows what is typed.
    const tax = { ...(current.tax as unknown as TaxContext) };
    if (tax.supplierState) tax.placeOfSupply = body.placeOfSupply ?? tax.supplierState;
    let sections;
    let computed;
    const header = toHeader(body, tax);
    try {
      sections = toStored(body, {
        currency: current.currency,
        lengthUnit: asLengthUnit(current.lengthUnit),
        costs,
      });
      // Worked out once without margins: the count kept for lists must not depend on who is looking.
      computed = compute({ ...current, ...header, sections }, await this.warningSettings(tx, false));
    } catch (err) {
      if (err instanceof QuoteContentError) this.refuse(err);
      throw err;
    }
    await saveQuoteVersion(tx, {
      tenantId: v.tenantId,
      userId: v.userId || null,
      versionId: current.id,
      ...(body.title !== undefined ? { title: body.title } : {}),
      header,
      sections,
      totals: {
        totalMinor: Number(computed.result.total.minor),
        payableMinor: Number(computed.result.payableRounded.minor),
        warningCount: computed.warnings.length,
      },
    });
  }

  /**
   * A template as content for a quote on a given day: lines picked from the catalogue carry that day's rate, and a
   * line whose catalogue item is gone forgets where it came from.
   */
  private async template(
    tx: TenantTx,
    id: string,
    on: string,
    currency: string,
  ): Promise<{ id: string; name: string; content: QuoteTemplateContent }> {
    const template = await getQuoteTemplate(tx, id);
    if (!template) throw new NotFoundException({ code: "not_found", message: "Template not found" });
    const itemIds = [
      ...new Set(
        template.content.sections
          .flatMap((s) => s.lines.map((l) => l.catalogItemId))
          .filter((x) => x != null),
      ),
    ];
    const known = new Set(
      (await tx.catalog_items.findMany({ where: { id: { in: itemIds } }, select: { id: true } })).map(
        (i) => i.id,
      ),
    );
    const rates = itemIds.length > 0 ? await ratesOn(tx, { currency, on, withCost: false }) : [];
    return {
      id: template.id,
      name: template.name,
      content: quoteTemplateContentSchema.parse(
        contentFromTemplate(template.content, {
          currency,
          rates: new Map(rates.map((rate) => [rate.itemId, rate.sellMinor])),
          known,
        }),
      ),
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

  /**
   * Takes one step in a version's life. The version is named in the request, so that a page that is out of date
   * cannot move a newer version; a step that does not exist from the version's state, or that the caller's
   * discount limit does not cover, is refused with the reason.
   */
  private async take(
    id: string,
    body: z.infer<typeof quoteStepSchema>,
    action: QuoteAction,
  ): Promise<QuoteView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.quote(tx, id);
      const version = await getQuoteVersion(tx, { quoteId: id, versionNo: body.version });
      if (!version) throw new NotFoundException({ code: "not_found", message: "Version not found" });
      const move = QUOTE_TRANSITIONS[action];
      const versions = await listQuoteVersions(tx, id);
      const computed = compute(version, await this.warningSettings(tx, false));
      const { result } = computed;
      const settings = await this.settings(tx);
      const limit = discountLimitFor(v, settings.discountLimits);
      if (
        !this.steps(version, versions, result.discountPercent, limit, isComplete(computed)).includes(action)
      ) {
        const within = withinDiscountLimit(result.discountPercent, limit);
        if (!move.from.includes(version.status)) {
          throw new ConflictException({
            code: "quote_wrong_state",
            message: `A quote that is ${version.status} cannot take this step`,
          });
        }
        if ((action === "issue" || action === "submit") && !version.sections.some((s) => s.lines.length > 0))
          throw new ConflictException({ code: "quote_empty", message: "The quote has no lines yet" });
        if ((action === "issue" || action === "submit") && !isComplete(computed)) {
          throw new ConflictException({
            code: "quote_incomplete",
            message: "Some lines are not complete yet: finish them first",
          });
        }
        if (action === "issue" && !within) {
          throw new ConflictException({
            code: "approval_needed",
            message: "The discount is above what you may give: send the quote for approval",
          });
        }
        if (action === "submit" && within) {
          throw new ConflictException({
            code: "approval_not_needed",
            message: "The discount is within what you may give: the quote can be issued",
          });
        }
        if (action === "approve" && !within) {
          throw new ForbiddenException({
            code: "discount_above_limit",
            message: "The discount is above what you may approve",
          });
        }
        throw new ForbiddenException({ code: "forbidden", message: "You may not take this step" });
      }

      let dates: { issueDate?: string; validUntil?: string } = {};
      if (action === "issue") {
        const today = await this.today(tx);
        const issueDate = version.issueDate ?? today;
        const validUntil = version.validUntil ?? addDays(issueDate, settings.validityDays);
        if (validUntil < today) {
          throw new ConflictException({
            code: "validity_passed",
            message: "The quote's validity has already ended: change its dates first",
          });
        }
        dates = { issueDate, validUntil };
      }
      const moved = await moveQuoteVersion(tx, {
        versionId: version.id,
        from: move.from,
        to: move.to,
        userId: v.userId || null,
        note: body.note ?? null,
        ...dates,
      });
      if (!moved) {
        throw new ConflictException({
          code: "quote_wrong_state",
          message: "Someone else has just moved this quote: look at it again",
        });
      }
      // One quote in force at a time: issuing a version replaces the one issued before it.
      if (action === "issue") await supersedeIssuedVersions(tx, { quoteId: id, exceptVersionId: version.id });
      // Those who may approve hear that a quote waits; its author hears what was decided.
      if (action === "submit") {
        await notifyQuoteApprovalRequested(tx, {
          quoteId: id,
          versionNo: version.versionNo,
          byUserId: v.userId || null,
          discountPercent: result.discountPercent,
        });
      }
      if ((action === "approve" || action === "return") && version.submittedBy) {
        await notifyQuoteDecided(tx, {
          quoteId: id,
          versionNo: version.versionNo,
          toUserId: version.submittedBy,
          byUserId: v.userId || null,
          decision: action === "approve" ? "approved" : "returned",
          note: body.note ?? null,
        });
      }
      const after = await getQuoteVersion(tx, { quoteId: id, versionNo: body.version });
      if (!after) throw new Error("Moved quote is not readable");
      return this.view(tx, await this.quote(tx, id), after);
    });
  }

  /** Sends a draft whose discount is above the caller's limit to those who may approve it. */
  @RequirePermissions("quotes.write")
  @AuditEntity({ type: "quote" })
  @Post("quotes/:id/submit")
  @HttpCode(200)
  @ApiZodBody(quoteStepSchema)
  @ApiZodResponse(200, quoteView)
  submit(
    @Param("id", idParam) id: string,
    @ZodBody(quoteStepSchema) body: z.infer<typeof quoteStepSchema>,
  ): Promise<QuoteView> {
    return this.take(id, body, "submit");
  }

  /** Approves a waiting version; only up to the approver's own discount limit. */
  @RequirePermissions("quotes.approve")
  @AuditEntity({ type: "quote" })
  @Post("quotes/:id/approve")
  @HttpCode(200)
  @ApiZodBody(quoteStepSchema)
  @ApiZodResponse(200, quoteView)
  approve(
    @Param("id", idParam) id: string,
    @ZodBody(quoteStepSchema) body: z.infer<typeof quoteStepSchema>,
  ): Promise<QuoteView> {
    return this.take(id, body, "approve");
  }

  /**
   * Returns a waiting or approved version to draft, so that it can be changed: by an approver who does not agree,
   * or by its author who thought again. An approval already given is lost, because the figures may change.
   */
  @RequirePermissions("quotes.read")
  @AuditEntity({ type: "quote" })
  @Post("quotes/:id/return")
  @HttpCode(200)
  @ApiZodBody(quoteStepSchema)
  @ApiZodResponse(200, quoteView)
  sendBack(
    @Param("id", idParam) id: string,
    @ZodBody(quoteStepSchema) body: z.infer<typeof quoteStepSchema>,
  ): Promise<QuoteView> {
    return this.take(id, body, "return");
  }

  /** Issues a version: from draft when its discount is within the caller's limit, else only once approved. */
  @RequirePermissions("quotes.write")
  @AuditEntity({ type: "quote" })
  @Post("quotes/:id/issue")
  @HttpCode(200)
  @ApiZodBody(quoteStepSchema)
  @ApiZodResponse(200, quoteView)
  issue(
    @Param("id", idParam) id: string,
    @ZodBody(quoteStepSchema) body: z.infer<typeof quoteStepSchema>,
  ): Promise<QuoteView> {
    return this.take(id, body, "issue");
  }

  @RequirePermissions("quotes.write")
  @AuditEntity({ type: "quote" })
  @Post("quotes/:id/accept")
  @HttpCode(200)
  @ApiZodBody(quoteStepSchema)
  @ApiZodResponse(200, quoteView)
  accept(
    @Param("id", idParam) id: string,
    @ZodBody(quoteStepSchema) body: z.infer<typeof quoteStepSchema>,
  ): Promise<QuoteView> {
    return this.take(id, body, "accept");
  }

  @RequirePermissions("quotes.write")
  @AuditEntity({ type: "quote" })
  @Post("quotes/:id/decline")
  @HttpCode(200)
  @ApiZodBody(quoteStepSchema)
  @ApiZodResponse(200, quoteView)
  decline(
    @Param("id", idParam) id: string,
    @ZodBody(quoteStepSchema) body: z.infer<typeof quoteStepSchema>,
  ): Promise<QuoteView> {
    return this.take(id, body, "decline");
  }

  /**
   * Starts the next version as a draft copy of the newest one, which must be issued, declined or expired. The
   * issued version stays in force until the new one is issued.
   */
  @RequirePermissions("quotes.write")
  @AuditEntity({ type: "quote" })
  @Post("quotes/:id/versions")
  @ApiZodResponse(201, quoteView, "Created")
  async revise(@Param("id", idParam) id: string): Promise<QuoteView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.quote(tx, id);
      const newest = await getQuoteVersion(tx, { quoteId: id });
      if (!newest) throw new Error("A quote without a version");
      if (!REVISABLE_QUOTE_STATUSES.includes(newest.status)) {
        throw new ConflictException({
          code: "quote_wrong_state",
          message: `A quote that is ${newest.status} cannot get a new version`,
        });
      }
      const today = await this.today(tx);
      const made = await copyQuoteVersion(tx, {
        userId: v.userId || null,
        fromVersionId: newest.id,
        issueDate: today,
        validUntil: addDays(today, (await this.settings(tx)).validityDays),
      });
      const draft = made ? await getQuoteVersion(tx, { quoteId: id, versionNo: made.versionNo }) : null;
      if (!draft) throw new Error("New version is not readable");
      return this.view(tx, await this.quote(tx, id), draft);
    });
  }

  /** Discards a draft version that is not the first; the quote then shows the version before it again. */
  @RequirePermissions("quotes.write")
  @AuditEntity({ type: "quote" })
  @Delete("quotes/:id/versions/:no")
  @HttpCode(200)
  @ApiZodResponse(200, quoteView)
  async discard(
    @Param("id", idParam) id: string,
    @Param("no", new ZodValidationPipe(z.coerce.number().int().min(1).max(9999))) no: number,
  ): Promise<QuoteView> {
    let stale: string[] = [];
    const result = await this.tdb.run(async (tx) => {
      await this.quote(tx, id);
      const newest = await getQuoteVersion(tx, { quoteId: id });
      if (newest?.versionNo !== no)
        throw new NotFoundException({ code: "not_found", message: "Version not found" });
      if (newest.status !== "draft" || newest.versionNo === 1) {
        throw new ConflictException({
          code: "quote_wrong_state",
          message: "Only a draft version after the first can be discarded",
        });
      }
      stale = await quoteDocumentKeys(tx, { quoteId: id, versionId: newest.id });
      await deleteQuoteVersion(tx, newest.id);
      const before = await getQuoteVersion(tx, { quoteId: id });
      if (!before) throw new Error("A quote without a version");
      return this.view(tx, await this.quote(tx, id), before);
    });
    await this.removeFiles(stale);
    return result;
  }

  /** What changed from one version to another, with every figure of both worked out by the engine. */
  @RequirePermissions("quotes.read")
  @Get("quotes/:id/compare")
  @ApiZodResponse(200, comparison)
  async compare(
    @Param("id", idParam) id: string,
    @Query(new ZodValidationPipe(compareQuery)) q: z.infer<typeof compareQuery>,
  ): Promise<z.infer<typeof comparison>> {
    return this.tdb.run(async (tx) => {
      const quote = await this.quote(tx, id);
      const settings = await this.warningSettings(tx, false);
      const read = async (versionNo: number) => {
        const version = await getQuoteVersion(tx, { quoteId: id, versionNo });
        if (!version) throw new NotFoundException({ code: "not_found", message: "Version not found" });
        return toView(version, compute(version, settings));
      };
      const from = await read(q.from);
      const to = await read(q.to);
      return {
        id: quote.id,
        number: quote.number,
        title: quote.title,
        projectId: quote.projectId,
        currency: to.currency,
        from: { versionNo: from.versionNo, status: from.status },
        to: { versionNo: to.versionNo, status: to.status },
        ...diffVersions(from, to),
      };
    });
  }

  /** The workspace's quote templates, by name. */
  @RequirePermissions("quotes.read")
  @Get("quote-templates")
  @ApiZodResponse(200, templateList)
  async templates(): Promise<z.infer<typeof templateList>> {
    return { items: (await this.tdb.run((tx) => listQuoteTemplates(tx))).map(toTemplateSummary) };
  }

  /** One template with what it holds, its catalogue lines at the rates of the day asked for. */
  @RequirePermissions("quotes.read")
  @Get("quote-templates/:id")
  @ApiZodResponse(200, templateView)
  async templateContent(
    @Param("id", idParam) id: string,
    @Query(new ZodValidationPipe(templateQuery)) q: z.infer<typeof templateQuery>,
  ): Promise<z.infer<typeof templateView>> {
    const tenantId = this.viewer().tenantId;
    return this.tdb.run(async (tx) => {
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { base_currency: true },
      });
      return this.template(tx, id, q.on ?? (await this.today(tx)), tenant?.base_currency.trim() ?? "");
    });
  }

  /**
   * Keeps the shape of a quote as a template: its rooms and items with their rates, its schedule, terms and
   * materials, without the measurements of that one home. The newest version of the quote is taken.
   */
  @RequirePermissions("quotes.templates.manage")
  @AuditEntity({ type: "quote_template" })
  @Post("quote-templates")
  @ApiZodBody(createQuoteTemplateSchema)
  @ApiZodResponse(201, templateSummary, "Created")
  async createTemplate(
    @ZodBody(createQuoteTemplateSchema) body: z.infer<typeof createQuoteTemplateSchema>,
  ): Promise<z.infer<typeof templateSummary>> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.quote(tx, body.quoteId);
      const version = await getQuoteVersion(tx, { quoteId: body.quoteId });
      if (!version) throw new Error("A quote without a version");
      const made = await createQuoteTemplate(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        name: body.name,
        content: quoteTemplateContentSchema.parse(templateFromVersion(version)),
      });
      if (!made) {
        throw new ConflictException({ code: "name_taken", message: "A template already has this name" });
      }
      const row = (await listQuoteTemplates(tx)).find((t) => t.id === made.id);
      if (!row) throw new Error("Created template is not readable");
      return toTemplateSummary(row);
    });
  }

  @RequirePermissions("quotes.templates.manage")
  @AuditEntity({ type: "quote_template" })
  @Patch("quote-templates/:id")
  @ApiZodBody(renameQuoteTemplateSchema)
  @ApiZodResponse(200, templateSummary)
  async renameTemplate(
    @Param("id", idParam) id: string,
    @ZodBody(renameQuoteTemplateSchema) body: z.infer<typeof renameQuoteTemplateSchema>,
  ): Promise<z.infer<typeof templateSummary>> {
    return this.tdb.run(async (tx) => {
      const outcome = await renameQuoteTemplate(tx, { id, name: body.name });
      if (outcome === "missing")
        throw new NotFoundException({ code: "not_found", message: "Template not found" });
      if (outcome === "taken") {
        throw new ConflictException({ code: "name_taken", message: "A template already has this name" });
      }
      const row = (await listQuoteTemplates(tx)).find((t) => t.id === id);
      if (!row) throw new Error("Renamed template is not readable");
      return toTemplateSummary(row);
    });
  }

  /** Removes a template. Quotes that were started from it are not touched: they hold their own copy. */
  @RequirePermissions("quotes.templates.manage")
  @AuditEntity({ type: "quote_template" })
  @Delete("quote-templates/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async removeTemplate(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      if (!(await deleteQuoteTemplate(tx, id)))
        throw new NotFoundException({ code: "not_found", message: "Template not found" });
      return { id };
    });
  }

  @RequirePermissions("quotes.delete")
  @AuditEntity({ type: "quote" })
  @Delete("quotes/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    let stale: string[] = [];
    const result = await this.tdb.run(async (tx) => {
      await this.quote(tx, id);
      // A contract, also a cancelled one, is a record of what was agreed from this quote.
      if ((await findContracts(tx, { quoteId: id })).length > 0) {
        throw new ConflictException({
          code: "quote_has_contract",
          message: "This quote has a contract and cannot be removed",
        });
      }
      stale = await quoteDocumentKeys(tx, { quoteId: id });
      await deleteQuote(tx, id);
      return { id };
    });
    await this.removeFiles(stale);
    return result;
  }

  private async documentView(
    tx: TenantTx,
    quote: QuoteRow,
    document: QuoteDocumentRow,
  ): Promise<DocumentView> {
    const versions = await listQuoteVersions(tx, quote.id);
    const versionNo = versions.find((v) => v.id === document.versionId)?.versionNo ?? 1;
    return {
      id: document.id,
      status: document.status,
      locale: document.locale as Locale,
      versionNo,
      fileName: pdfFileName(quote.number, versionNo, document.locale),
      bytes: document.bytes,
      pages: document.pages,
      sha256: document.sha256,
    };
  }

  /** The document of this quote with this id, if the caller can see the quote. */
  private async document(
    tx: TenantTx,
    id: string,
    documentId: string,
  ): Promise<{ quote: QuoteRow; document: QuoteDocumentRow }> {
    const quote = await this.quote(tx, id);
    const document = await getQuoteDocument(tx, documentId);
    if (document?.quoteId !== id)
      throw new NotFoundException({ code: "not_found", message: "Document not found" });
    return { quote, document };
  }

  /**
   * Asks for the PDF of a version, in a language. The worker prints it; this answers at once with where it stands.
   * Asking again while nothing has changed (the quote, the letterhead, the language) finds the same document, and
   * the same file once it is there. A version that has not gone out is printed with "Draft" across it.
   */
  @RequirePermissions("quotes.read")
  @AuditEntity({ type: "quote_document" })
  @Post("quotes/:id/pdf")
  @HttpCode(202)
  @ApiZodBody(pdfRequest)
  @ApiZodResponse(202, documentView, "Accepted")
  async requestPdf(
    @Param("id", idParam) id: string,
    @ZodBody(pdfRequest) body: z.infer<typeof pdfRequest>,
  ): Promise<DocumentView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const quote = await this.quote(tx, id);
      const version = await getQuoteVersion(tx, { quoteId: id, versionNo: body.version });
      if (!version) throw new NotFoundException({ code: "not_found", message: "Version not found" });
      // Without margins: what is printed must not depend on who asks for it.
      const computed = compute(version, await this.warningSettings(tx, false));
      const tenant = await tx.tenants.findUnique({
        where: { id: v.tenantId },
        select: { name: true, default_locale: true, region: true },
      });
      const locale = body.locale ?? LOCALES.find((l) => l === tenant?.default_locale) ?? "en";
      const [project] = await findProjects(tx, { id: quote.projectId });
      if (!project) throw new NotFoundException({ code: "not_found", message: "Quote not found" });
      const { letterhead, logo } = await readLetterhead(tx);
      const input = documentInput({
        locale,
        workspaceName: tenant?.name ?? "",
        letterhead,
        logo,
        client: project.client,
        property: project.property,
        number: quote.number,
        title: quote.title,
        amountInWords: amountInWords(
          computed.result.payableRounded.minor,
          version.currency,
          wordsSystemFor(locale, tenant?.region ?? ""),
        ),
        version: toView(version, computed),
      });
      const { document, queued } = await requestQuoteDocument(tx, {
        tenantId: v.tenantId,
        userId: v.userId || null,
        quoteId: id,
        versionId: version.id,
        locale,
        input: input as unknown as Record<string, unknown>,
        inputHash: hashInput(input),
      });
      if (queued) {
        try {
          // Inside the transaction: if the queue cannot take the job, nothing was asked for and it can be tried again.
          await this.queue.enqueue("quote-pdf", { tenantId: v.tenantId, documentId: document.id });
        } catch {
          throw new ServiceUnavailableException({
            code: "queue_unavailable",
            message: "The PDF could not be started right now. Please try again in a moment.",
          });
        }
      }
      return this.documentView(tx, quote, document);
    });
  }

  @RequirePermissions("quotes.read")
  @Get("quotes/:id/pdf/:documentId")
  @ApiZodResponse(200, documentView)
  async pdfState(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
  ): Promise<DocumentView> {
    return this.tdb.run(async (tx) => {
      const { quote, document } = await this.document(tx, id, documentId);
      return this.documentView(tx, quote, document);
    });
  }

  /** The PDF itself, checked against the checksum that was recorded when it was stored. */
  @RequirePermissions("quotes.read")
  @Get("quotes/:id/pdf/:documentId/file")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The PDF" })
  async pdfFile(
    @Param("id", idParam) id: string,
    @Param("documentId", idParam) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { document, view } = await this.tdb.run(async (tx) => {
      const found = await this.document(tx, id, documentId);
      return { document: found.document, view: await this.documentView(tx, found.quote, found.document) };
    });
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
      await this.tdb.run((tx) => tx.quote_documents.deleteMany({ where: { id: document.id } }));
      await this.removeFiles([document.objectKey]);
      throw new NotFoundException({ code: "file_missing", message: "The PDF has to be made again" });
    }
    // Set only on success so that error responses keep the JSON content type of the common error shape.
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${view.fileName}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }
}
