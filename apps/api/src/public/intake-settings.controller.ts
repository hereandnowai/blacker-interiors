import { BadRequestException, Controller, Get, Inject, Put } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { BUDGET_TIERS, intakeSettingsSchema, type IntakeSettings } from "@designos/config";
import { intakeSettings, saveIntakeSettings } from "@designos/db";
import { ROOM_TYPES } from "@designos/floorplan";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const view = z.object({
  settings: intakeSettingsSchema,
  /** What the rate cards are in: the workspace's currency and unit of area, and the kinds of room there are. */
  currency: z.string(),
  areaUnit: z.enum(["sqft", "sqm"]),
  roomTypes: z.array(z.enum(ROOM_TYPES)),
  tiers: z.array(z.enum(BUDGET_TIERS)),
});
type View = z.infer<typeof view>;

/**
 * What a workspace sets about its public plan page (Phase 3 S14): whether it exists, how wide the budget range
 * is shown, and what a unit of area of each kind of room usually comes to with this firm at each budget tier.
 * The rates are the firm's own figures, typed by the firm: nothing here is worked out or guessed by the program,
 * and the page cannot be switched on before every tier has a rate.
 */
@ApiTags("settings")
@Controller("intake-settings")
export class IntakeSettingsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private read(): Promise<View> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { base_currency: true, area_unit: true },
      });
      return {
        settings: await intakeSettings(tx),
        currency: tenant?.base_currency.trim() ?? "",
        areaUnit: tenant?.area_unit === "sqm" ? "sqm" : "sqft",
        roomTypes: [...ROOM_TYPES],
        tiers: [...BUDGET_TIERS],
      };
    });
  }

  @RequirePermissions("tenant.settings.read")
  @Get()
  @ApiZodResponse(200, view)
  get(): Promise<View> {
    return this.read();
  }

  /** Replaces the settings as a whole. A rate for a kind of room that does not exist is refused. */
  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "intake_settings" })
  @Put()
  @ApiZodBody(intakeSettingsSchema)
  @ApiZodResponse(200, view)
  async save(@ZodBody(intakeSettingsSchema) body: IntakeSettings): Promise<View> {
    const known = new Set<string>(ROOM_TYPES);
    const unknown = BUDGET_TIERS.flatMap((tier) => Object.keys(body.rates[tier])).filter(
      (type) => !known.has(type),
    );
    if (unknown.length > 0)
      throw new BadRequestException({
        code: "validation_failed",
        message: "A rate is for a kind of room that does not exist",
        details: [{ path: "rates", unknown: [...new Set(unknown)] }],
      });
    const ctx = requestContext.require();
    await this.tdb.run((tx) =>
      saveIntakeSettings(tx, {
        tenantId: requestContext.requireTenant().id,
        settings: body,
        userId: ctx.principal?.userId ?? null,
      }),
    );
    return this.read();
  }
}
