import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Put,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { RequirePermissions, TenantMember } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import {
  auditPage,
  auditQuery,
  membersResponse,
  meResponse,
  putSettingBody,
  settingKey,
  tenantResponse,
  type AuditQuery,
} from "./tenant.dto.js";
import type { z } from "zod";

@ApiTags("tenant")
@Controller()
export class TenantController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  @TenantMember()
  @Get("me")
  @ApiZodResponse(200, meResponse)
  me(): z.infer<typeof meResponse> {
    const ctx = requestContext.require();
    const tenant = requestContext.requireTenant();
    return {
      userId: ctx.principal?.userId ?? "",
      email: ctx.principal?.email ?? "",
      tenant: { id: tenant.id, slug: tenant.slug, source: tenant.source },
      role: ctx.roleKey ?? "",
      permissions: [...(ctx.permissions ?? [])].sort(),
    };
  }

  @RequirePermissions("tenant.settings.read")
  @Get("tenant")
  @ApiZodResponse(200, tenantResponse)
  async tenant(): Promise<z.infer<typeof tenantResponse>> {
    const id = requestContext.requireTenant().id;
    const t = await this.tdb.run((tx) => tx.tenants.findUnique({ where: { id } }));
    if (!t) throw new NotFoundException({ code: "not_found", message: "Tenant not found" });
    return {
      id: t.id,
      slug: t.slug,
      name: t.name,
      region: t.region.trim(),
      baseCurrency: t.base_currency.trim(),
      defaultLocale: t.default_locale as "en" | "ta" | "hi" | "ar",
      locales: t.locales,
      lengthUnit: t.length_unit,
      areaUnit: t.area_unit,
      timezone: t.timezone,
      taxProfile: t.tax_profile as Record<string, unknown>,
      aiEnabled: t.ai_enabled,
      aiPolicy: t.ai_policy as "on" | "groq_only" | "off" | "local_only",
    };
  }

  @RequirePermissions("roles.read")
  @Get("roles")
  async roles(): Promise<{ items: { key: string; name: string; permissions: string[] }[] }> {
    const rows = await this.tdb.run((tx) =>
      tx.roles.findMany({
        orderBy: { key: "asc" },
        select: { key: true, name: true, role_permissions: { select: { permission: true } } },
      }),
    );
    return {
      items: rows.map((r) => ({
        key: r.key,
        name: r.name,
        permissions: r.role_permissions.map((p) => p.permission).sort(),
      })),
    };
  }

  /** Active members of the workspace: who a lead, task or project can be assigned to. */
  @RequirePermissions("users.read")
  @Get("members")
  @ApiZodResponse(200, membersResponse)
  async members(): Promise<z.infer<typeof membersResponse>> {
    const rows = await this.tdb.run((tx) =>
      tx.memberships.findMany({
        where: { status: "active", users: { status: "active" } },
        select: {
          user_id: true,
          roles: { select: { key: true } },
          users: { select: { display_name: true, email: true } },
        },
      }),
    );
    return {
      items: rows
        .map((r) => ({
          userId: r.user_id,
          name: r.users.display_name,
          email: r.users.email,
          role: r.roles.key,
        }))
        .sort((a, b) => (a.name ?? a.email).localeCompare(b.name ?? b.email)),
    };
  }

  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "tenant_setting" })
  @Put("settings/:key")
  @ApiZodBody(putSettingBody)
  async putSetting(
    @Param("key", new ZodValidationPipe(settingKey)) key: string,
    @ZodBody(putSettingBody) body: z.infer<typeof putSettingBody>,
  ): Promise<{ id: string; key: string }> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.get()?.principal?.userId ?? null;
    const row = await this.tdb.run((tx) =>
      tx.tenant_settings.upsert({
        where: { tenant_id_key: { tenant_id: tenantId, key } },
        update: { value: body.value as never },
        create: { tenant_id: tenantId, key, value: body.value as never, created_by: userId },
        select: { id: true, key: true },
      }),
    );
    return row;
  }

  @RequirePermissions("audit.read")
  @Get("audit-events")
  @ApiZodResponse(200, auditPage)
  async audit(@Query(new ZodValidationPipe(auditQuery)) q: AuditQuery): Promise<z.infer<typeof auditPage>> {
    let cursor: { at: Date; id: string } | undefined;
    if (q.cursor) {
      try {
        const [at, id] = Buffer.from(q.cursor, "base64url").toString("utf8").split("|");
        cursor = { at: new Date(at ?? ""), id: id ?? "" };
        if (Number.isNaN(cursor.at.getTime()) || !cursor.id) throw new Error("bad cursor");
      } catch {
        throw new BadRequestException({ code: "invalid_cursor", message: "Invalid cursor" });
      }
    }
    const rows = await this.tdb.run((tx) =>
      tx.audit_events.findMany({
        where: {
          ...(q.entityType ? { entity_type: q.entityType } : {}),
          ...(q.action ? { action: q.action } : {}),
          ...(q.from || q.to
            ? {
                created_at: {
                  ...(q.from ? { gte: new Date(q.from) } : {}),
                  ...(q.to ? { lte: new Date(q.to) } : {}),
                },
              }
            : {}),
          ...(cursor
            ? { OR: [{ created_at: { lt: cursor.at } }, { created_at: cursor.at, id: { lt: cursor.id } }] }
            : {}),
        },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        take: q.limit + 1,
        select: {
          id: true,
          created_at: true,
          actor_user_id: true,
          actor_kind: true,
          action: true,
          entity_type: true,
          entity_id: true,
          request_id: true,
        },
      }),
    );
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => ({
        id: r.id,
        createdAt: r.created_at.toISOString(),
        actorUserId: r.actor_user_id,
        actorKind: r.actor_kind,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        requestId: r.request_id,
      })),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(`${last.created_at.toISOString()}|${last.id}`).toString("base64url")
          : null,
    };
  }
}
