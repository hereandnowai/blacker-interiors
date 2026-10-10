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
import {
  createQuoteSchema,
  EDITABLE_QUOTE_STATUSES,
  formatQuoteNumber,
  MEASURES,
  QUOTE_LINE_KINDS,
  QUOTE_ROUNDINGS,
  QUOTE_STATUSES,
  quoteContentSchema,
  quoteDiscountSchema,
  type QuoteContent,
} from "@designos/config";
import {
  createQuote,
  deleteQuote,
  findProjects,
  findQuotes,
  getQuoteVersion,
  nextQuoteSequence,
  ratesOn,
  saveQuoteVersion,
  type QuoteRow,
  type QuoteVersionRow,
  type TenantTx,
} from "@designos/db";
import type { TaxContext } from "@designos/calc";
import { amountInWords, wordsSystemFor } from "@designos/i18n/words";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import {
  asLengthUnit,
  compute,
  QuoteContentError,
  taxContextFromProfile,
  toHeader,
  toStored,
  toView,
  type WarningSettings,
} from "./quote-model.js";

const idParam = new ZodValidationPipe(z.uuid());

export const NUMBER_PREFIX_KEY = "quotes.number_prefix";
export const MARGIN_LIMITS_KEY = "quotes.margin_limits";
/** P2-Q5: a line under 15% or a quote under 20% is worth a second look, where costs are known. */
const DEFAULT_MARGIN_LIMITS = { line: "15", quote: "20" };
/** P2-Q7: a quote is valid for 15 days unless it says otherwise. */
const DEFAULT_VALIDITY_DAYS = 15;

const minor = z.number().int();
const discount = quoteDiscountSchema.nullable();
const at = z.object({ section: z.number().int(), line: z.number().int() }).nullable();

const lineView = z.object({
  id: z.uuid(),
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
  /** True while the version shown may still be changed, and the caller may change quotes. */
  editable: z.boolean(),
  /** What is payable, in words, the way the workspace writes amounts (lakh and crore, million, or Arabic). */
  amountInWords: z.string(),
  /** The words the term warnings look for on top of the engine's own, so that the editor's preview finds the same. */
  warningKeywords: z.array(z.string()),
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
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? "",
      seesAllProjects: has("projects.read_all"),
      canWrite: has("quotes.write"),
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

  private async settings(
    tx: TenantTx,
  ): Promise<{ prefix: string; margins: { line: string; quote: string } }> {
    const rows = await tx.tenant_settings.findMany({
      where: { key: { in: [NUMBER_PREFIX_KEY, MARGIN_LIMITS_KEY] } },
      select: { key: true, value: true },
    });
    const value = (key: string): unknown => rows.find((r) => r.key === key)?.value;
    const prefix = z
      .string()
      .regex(/^[A-Za-z0-9]{1,8}$/)
      .safeParse(value(NUMBER_PREFIX_KEY));
    const margins = z
      .object({
        line: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/),
        quote: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/),
      })
      .safeParse(value(MARGIN_LIMITS_KEY));
    return {
      prefix: prefix.success ? prefix.data : "Q",
      margins: margins.success ? margins.data : DEFAULT_MARGIN_LIMITS,
    };
  }

  /** The words the warnings look for on top of the defaults: the tags of the workspace's catalogue. */
  private async warningSettings(tx: TenantTx, withMargins: boolean): Promise<WarningSettings> {
    const tags = await tx.$queryRaw<{ tag: string }[]>`
      SELECT DISTINCT unnest(tags) AS tag FROM app.catalog_items WHERE active LIMIT 200`;
    const margins = withMargins ? (await this.settings(tx)).margins : null;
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
      select: { default_locale: true, region: true },
    });
    return {
      id: quote.id,
      number: quote.number,
      title: quote.title,
      projectId: quote.projectId,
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

  private refuse(err: QuoteContentError): never {
    throw new BadRequestException({
      code: "quote_invalid",
      message: err.message,
      details: { problem: err.code, ...err.at },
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
      const { prefix } = await this.settings(tx);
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
          validUntil: addDays(today, DEFAULT_VALIDITY_DAYS),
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
      const quote = await this.quote(tx, made.quoteId);
      const version = await getQuoteVersion(tx, { quoteId: made.quoteId });
      if (!version) throw new Error("Created quote is not readable");
      return this.view(tx, quote, version);
    });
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
   * from what was sent; a line that cannot be worked out refuses the save and says which line.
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
    const v = this.viewer();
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
      // The catalogue items the lines name must be this workspace's; what each costs is kept for margin checks.
      const itemIds = [
        ...new Set(
          body.sections.flatMap((s) => s.lines.map((l) => l.catalogItemId)).filter((x) => x != null),
        ),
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
      const tenant = await tx.tenants.findUnique({ where: { id: v.tenantId }, select: { timezone: true } });
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tenant?.timezone ?? "UTC" }).format(
        new Date(),
      );
      const rates =
        itemIds.length > 0
          ? await ratesOn(tx, { currency: current.currency, on: body.issueDate ?? today, withCost: true })
          : [];
      const costs = new Map(
        rates.filter((r) => r.costMinor !== null).map((r) => [r.itemId, r.costMinor ?? 0]),
      );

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
      const saved = await getQuoteVersion(tx, { quoteId: id });
      if (!saved) throw new Error("Saved quote is not readable");
      return this.view(tx, await this.quote(tx, quote.id), saved);
    });
  }

  @RequirePermissions("quotes.delete")
  @AuditEntity({ type: "quote" })
  @Delete("quotes/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.quote(tx, id);
      await deleteQuote(tx, id);
      return { id };
    });
  }
}
