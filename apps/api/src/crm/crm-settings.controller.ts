import { BadRequestException, Controller, Get, Inject, Put } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { assignmentSchema, firstResponseMinutesSchema, workingCalendarSchema } from "@designos/config";
import {
  assignmentSettings,
  crmSettings,
  leadTakers,
  saveAssignment,
  saveCrmSettings,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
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
