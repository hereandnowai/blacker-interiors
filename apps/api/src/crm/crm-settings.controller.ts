import { Controller, Get, Inject, Put } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { firstResponseMinutesSchema, workingCalendarSchema } from "@designos/config";
import { crmSettings, saveCrmSettings } from "@designos/db";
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

/**
 * Working calendar and first-response time of a workspace (PRD 2 "working calendar", M1 "SLA timers"). A workspace
 * that has set nothing gets the defaults. A change applies to leads created afterwards; timers already running keep
 * the time they were given.
 */
@ApiTags("crm")
@Controller("crm/settings")
export class CrmSettingsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  @RequirePermissions("tenant.settings.read")
  @Get()
  @ApiZodResponse(200, settingsResponse)
  get(): Promise<z.infer<typeof settingsResponse>> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run((tx) => crmSettings(tx, tenantId));
  }

  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "crm_settings", captureResult: true })
  @Put()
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
