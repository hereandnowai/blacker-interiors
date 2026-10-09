import { BadRequestException, Controller, Get, Inject, Put, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  assignmentSchema,
  captureSchema,
  costPerUnit,
  firstResponseMinutesSchema,
  LEAD_SOURCES,
  scoringSchema,
  sourceCostsSchema,
  workingCalendarSchema,
} from "@designos/config";
import {
  assignmentSettings,
  captureSettings,
  crmSettings,
  leadsBySource,
  leadTakers,
  saveAssignment,
  saveCaptureSettings,
  saveCrmSettings,
  saveScoring,
  saveSourceCosts,
  scoringSettings,
  sourceCosts,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const settingsBody = z
  .object({ calendar: workingCalendarSchema, firstResponseMinutes: firstResponseMinutesSchema })
  .strict();
const settingsResponse = settingsBody.extend({ timezone: z.string() });
const assignmentResponse = assignmentSchema.extend({
  /** Who can be given leads: active members whose role includes `leads.read`. */
  candidates: z.array(z.object({ userId: z.uuid(), name: z.string().nullable(), email: z.string() })),
});

/**
 * Working calendar and first-response time of a workspace (PRD 2 "working calendar", M1 "SLA timers"). A workspace
 * that has set nothing gets the defaults. A change applies to leads created afterwards; timers already running keep
 * the time they were given.
 */
const sourceQuery = z.object({
  /** A calendar month on the workspace's clock, like 2026-10. Defaults to the current month. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});
const sourceCostsBody = z.object({ costs: sourceCostsSchema }).strict();
const sourceReport = z.object({
  month: z.string(),
  currency: z.string().length(3),
  items: z.array(
    z.object({
      source: z.enum(LEAD_SOURCES),
      /** Leads created in the month, and where they stand today. */
      leads: z.number().int(),
      won: z.number().int(),
      lost: z.number().int(),
      open: z.number().int(),
      /** What the source costs per month, when the workspace has entered it; minor units of `currency`. */
      monthlyCostMinor: z.number().int().nullable(),
      costPerLeadMinor: z.number().int().nullable(),
      costPerWinMinor: z.number().int().nullable(),
    }),
  ),
});

@ApiTags("crm")
@Controller("crm")
export class CrmSettingsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private async assignment(tx: TenantTx): Promise<z.infer<typeof assignmentResponse>> {
    return { ...(await assignmentSettings(tx)), candidates: await leadTakers(tx) };
  }

  /**
   * How leads without an owner are given one: rules by source or area first, then round robin (PRD M1). Reading and
   * changing it is for whoever may assign leads. An owner chosen by hand always wins over these rules.
   */
  @RequirePermissions("leads.assign")
  @Get("assignment")
  @ApiZodResponse(200, assignmentResponse)
  getAssignment(): Promise<z.infer<typeof assignmentResponse>> {
    return this.tdb.run((tx) => this.assignment(tx));
  }

  @RequirePermissions("leads.assign")
  @AuditEntity({ type: "crm_assignment", captureResult: true })
  @Put("assignment")
  @ApiZodBody(assignmentSchema)
  @ApiZodResponse(200, assignmentResponse)
  putAssignment(
    @ZodBody(assignmentSchema) body: z.infer<typeof assignmentSchema>,
  ): Promise<z.infer<typeof assignmentResponse>> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      const result = await saveAssignment(tx, { tenantId, settings: body, userId });
      if (!result.saved) {
        throw new BadRequestException({
          code: "invalid_member",
          message: "Leads can only be given to active members who can work on leads",
          details: { userIds: result.notTakers },
        });
      }
      return this.assignment(tx);
    });
  }

  /**
   * The public enquiry form: whether it is on, and which websites may show it inside their own pages. Off until the
   * workspace switches it on.
   */
  @RequirePermissions("pipeline.manage")
  @Get("capture")
  @ApiZodResponse(200, captureSchema)
  getCapture(): Promise<z.infer<typeof captureSchema>> {
    return this.tdb.run((tx) => captureSettings(tx));
  }

  @RequirePermissions("pipeline.manage")
  @AuditEntity({ type: "crm_capture", captureResult: true })
  @Put("capture")
  @ApiZodBody(captureSchema)
  @ApiZodResponse(200, captureSchema)
  putCapture(
    @ZodBody(captureSchema) body: z.infer<typeof captureSchema>,
  ): Promise<z.infer<typeof captureSchema>> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      await saveCaptureSettings(tx, { tenantId, settings: body, userId });
      return captureSettings(tx);
    });
  }

  /**
   * Every lead source for one month: how many leads it brought, what became of them, and what a lead and a win cost
   * when the workspace has entered the source's monthly cost (PRD M1 "source ROI", P1-Q4). It counts every lead in the
   * workspace, so it is for people who see all leads.
   */
  @RequirePermissions("leads.read", "leads.read_all")
  @Get("sources")
  @ApiZodResponse(200, sourceReport)
  async sources(
    @Query(new ZodValidationPipe(sourceQuery)) q: z.infer<typeof sourceQuery>,
  ): Promise<z.infer<typeof sourceReport>> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { base_currency: true, timezone: true },
      });
      const zone = tenant?.timezone ?? "UTC";
      // "This month" is the month on the workspace's clock, not the server's.
      const month =
        q.month ?? new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date()).slice(0, 7);
      const counts = await leadsBySource(tx, month);
      const costs = await sourceCosts(tx);
      return {
        month,
        currency: (tenant?.base_currency ?? "").trim(),
        items: LEAD_SOURCES.map((source) => {
          const count = counts.find((c) => c.source === source);
          const cost = costs[source] ?? null;
          return {
            source,
            leads: count?.leads ?? 0,
            won: count?.won ?? 0,
            lost: count?.lost ?? 0,
            open: count?.open ?? 0,
            monthlyCostMinor: cost,
            costPerLeadMinor: cost === null ? null : costPerUnit(cost, count?.leads ?? 0),
            costPerWinMinor: cost === null ? null : costPerUnit(cost, count?.won ?? 0),
          };
        }),
      };
    });
  }

  @RequirePermissions("pipeline.manage")
  @AuditEntity({ type: "crm_source_costs", captureResult: true })
  @Put("source-costs")
  @ApiZodBody(sourceCostsBody)
  @ApiZodResponse(200, sourceCostsBody)
  putSourceCosts(
    @ZodBody(sourceCostsBody) body: z.infer<typeof sourceCostsBody>,
  ): Promise<z.infer<typeof sourceCostsBody>> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      await saveSourceCosts(tx, { tenantId, costs: body.costs, userId });
      return { costs: await sourceCosts(tx) };
    });
  }

  /**
   * The weights of the rule-based lead score (PRD M1, P1-Q2): points for the budget band, the source, a first
   * response in time and a site visit done. Scores are worked out when leads are read, so a change shows at once.
   */
  @RequirePermissions("pipeline.manage")
  @Get("scoring")
  @ApiZodResponse(200, scoringSchema)
  getScoring(): Promise<z.infer<typeof scoringSchema>> {
    return this.tdb.run((tx) => scoringSettings(tx));
  }

  @RequirePermissions("pipeline.manage")
  @AuditEntity({ type: "crm_scoring", captureResult: true })
  @Put("scoring")
  @ApiZodBody(scoringSchema)
  @ApiZodResponse(200, scoringSchema)
  putScoring(
    @ZodBody(scoringSchema) body: z.infer<typeof scoringSchema>,
  ): Promise<z.infer<typeof scoringSchema>> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      await saveScoring(tx, { tenantId, settings: body, userId });
      return scoringSettings(tx);
    });
  }

  @RequirePermissions("tenant.settings.read")
  @Get("settings")
  @ApiZodResponse(200, settingsResponse)
  get(): Promise<z.infer<typeof settingsResponse>> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run((tx) => crmSettings(tx, tenantId));
  }

  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "crm_settings", captureResult: true })
  @Put("settings")
  @ApiZodBody(settingsBody)
  @ApiZodResponse(200, settingsResponse)
  put(@ZodBody(settingsBody) body: z.infer<typeof settingsBody>): Promise<z.infer<typeof settingsResponse>> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      await saveCrmSettings(tx, { tenantId, ...body, userId });
      return crmSettings(tx, tenantId);
    });
  }
}
