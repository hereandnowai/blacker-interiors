import { Controller, Get, Inject, Query } from "@nestjs/common";
import type { Db } from "@designos/db";
import { ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { Authenticated, PlatformOnly } from "../auth/access.js";
import { ApiZodResponse } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { DB } from "../tokens.js";

const myTenants = z.object({
  items: z.array(
    z.object({ slug: z.string(), name: z.string(), defaultLocale: z.string(), role: z.string() }),
  ),
});
const tenantsList = z.object({
  items: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      status: z.string(),
      region: z.string(),
      baseCurrency: z.string(),
      defaultLocale: z.string(),
      aiEnabled: z.boolean(),
      aiPolicy: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
const backupQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });

const profile = z.object({
  userId: z.uuid(),
  email: z.string(),
  platformRole: z.enum(["super_admin", "support_agent"]).nullable(),
});

/** Tenant switcher: only the signed-in user's own memberships. Works on the platform host without a tenant. */
@ApiTags("platform")
@Controller()
export class MeController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Authenticated()
  @Get("me/profile")
  @ApiZodResponse(200, profile)
  profile(): z.infer<typeof profile> {
    const p = requestContext.require().principal;
    return { userId: p?.userId ?? "", email: p?.email ?? "", platformRole: p?.platformRole ?? null };
  }

  @Authenticated()
  @Get("me/tenants")
  @ApiZodResponse(200, myTenants)
  async tenants(): Promise<z.infer<typeof myTenants>> {
    const userId = requestContext.require().principal?.userId ?? "";
    const rows = await this.db.tenantsOfUser(userId);
    return {
      items: rows.map((t) => ({
        slug: t.slug,
        name: t.name,
        defaultLocale: t.defaultLocale,
        role: t.roleKey,
      })),
    };
  }
}

/** Super-admin shell data. Reads use the platform role and are reasoned: every call names why it crosses tenants. */
@ApiTags("platform")
@Controller("platform")
export class PlatformController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @PlatformOnly()
  @Get("tenants")
  @ApiZodResponse(200, tenantsList)
  async tenants(): Promise<z.infer<typeof tenantsList>> {
    const rows = await this.db.asPlatform("super admin tenants list", (tx) =>
      tx.tenants.findMany({ orderBy: { name: "asc" } }),
    );
    return {
      items: rows.map((t) => ({
        slug: t.slug,
        name: t.name,
        status: t.status,
        region: t.region.trim(),
        baseCurrency: t.base_currency.trim(),
        defaultLocale: t.default_locale,
        aiEnabled: t.ai_enabled,
        aiPolicy: t.ai_policy,
        createdAt: t.created_at.toISOString(),
      })),
    };
  }

  @PlatformOnly()
  @Get("feature-flags")
  async flags(): Promise<{
    items: { key: string; tenantSlug: string | null; enabled: boolean; description: string | null }[];
  }> {
    const rows = await this.db.asPlatform("super admin feature flags", (tx) =>
      tx.feature_flags.findMany({
        orderBy: { key: "asc" },
        include: { tenants: { select: { slug: true } } },
      }),
    );
    return {
      items: rows.map((f) => ({
        key: f.key,
        tenantSlug: f.tenants?.slug ?? null,
        enabled: f.enabled,
        description: f.description,
      })),
    };
  }

  @PlatformOnly()
  @Get("backup-runs")
  async backups(@Query(new ZodValidationPipe(backupQuery)) q: z.infer<typeof backupQuery>): Promise<{
    latestRestoreTest: string | null;
    items: { kind: string; startedAt: string; finishedAt: string | null; result: string }[];
  }> {
    const rows = await this.db.asPlatform("super admin backup status", (tx) =>
      tx.backup_runs.findMany({ orderBy: { started_at: "desc" }, take: q.limit }),
    );
    const ok = rows.find((r) => r.kind === "restore_test" && r.result === "ok");
    return {
      latestRestoreTest: ok?.finished_at?.toISOString() ?? null,
      items: rows.map((r) => ({
        kind: r.kind,
        startedAt: r.started_at.toISOString(),
        finishedAt: r.finished_at?.toISOString() ?? null,
        result: r.result,
      })),
    };
  }
}
