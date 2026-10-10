import { Controller, Get, Inject, Put } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  BILLING_SETTINGS_KEY,
  billingSettingsFrom,
  billingSettingsSchema,
  financialYearStartFor,
  type BillingSettings,
} from "@designos/config";
import type { TenantTx } from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

/** What an invoice cannot show yet, for the screens to say so: the firm's tax number, a way to pay, a service code. */
const MISSING = ["taxNumber", "payment", "serviceCode"] as const;

const view = z.object({
  settings: billingSettingsSchema,
  /** The month the financial year starts in, as it applies: the one that is set, or the country's. */
  financialYearStartMonth: z.number().int().min(1).max(12),
  missing: z.array(z.enum(MISSING)),
});
type View = z.infer<typeof view>;

/** The workspace's billing settings, with the defaults where nothing is kept. */
export async function readBillingSettings(tx: TenantTx): Promise<BillingSettings> {
  const row = await tx.tenant_settings.findFirst({
    where: { key: BILLING_SETTINGS_KEY },
    select: { value: true },
  });
  return billingSettingsFrom(row?.value);
}

/** The month a workspace's financial year starts in: the one it has set, or its country's (April in India). */
export const financialYearStart = (settings: BillingSettings, region: string): number =>
  settings.financialYearStartMonth ?? financialYearStartFor(region);

/**
 * Billing settings (PRD M10, Phase 4 S5): the firm's tax number, how it is paid (a UPI ID, a bank account), how its
 * documents are numbered and when an invoice falls due. Whoever reads invoices reads them, to see what a document
 * will lack; whoever looks after the workspace's settings changes them. Nothing is required: what is empty is left
 * off the documents.
 */
@ApiTags("billing")
@Controller()
export class BillingSettingsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private async view(tx: TenantTx): Promise<View> {
    const tenant = await tx.tenants.findUnique({
      where: { id: requestContext.requireTenant().id },
      select: { region: true },
    });
    const region = tenant?.region.trim().toUpperCase() ?? "";
    const settings = await readBillingSettings(tx);
    return {
      settings,
      financialYearStartMonth: financialYearStart(settings, region),
      missing: MISSING.filter((what) =>
        what === "taxNumber"
          ? settings.taxNumber === null
          : what === "payment"
            ? settings.upi === null && settings.bank === null
            : // A service code (HSN or SAC) is India's rule.
              region === "IN" && settings.serviceCode === null,
      ),
    };
  }

  @RequirePermissions("invoices.read")
  @Get("billing-settings")
  @ApiZodResponse(200, view)
  async get(): Promise<View> {
    return this.tdb.run((tx) => this.view(tx));
  }

  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "billing_settings", captureResult: true })
  @Put("billing-settings")
  @ApiZodBody(billingSettingsSchema)
  @ApiZodResponse(200, view)
  async put(@ZodBody(billingSettingsSchema) body: BillingSettings): Promise<View> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    return this.tdb.run(async (tx) => {
      await tx.tenant_settings.upsert({
        where: { tenant_id_key: { tenant_id: tenantId, key: BILLING_SETTINGS_KEY } },
        update: { value: body as never },
        create: { tenant_id: tenantId, key: BILLING_SETTINGS_KEY, value: body as never, created_by: userId },
      });
      return this.view(tx);
    });
  }
}
