import { createHash } from "node:crypto";
import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Put,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  EMPTY_LETTERHEAD,
  LETTERHEAD_KEY,
  LETTERHEAD_LOGO_KEY,
  letterheadLogoSchema,
  letterheadSchema,
  LOGO_MAX_BYTES,
  LOGO_TYPES,
  logoUploadSchema,
  sniffLogoType,
  type LetterheadLogo,
  type LetterheadSettings,
} from "@designos/config";
import type { TenantTx } from "@designos/db";
import type { ObjectStore } from "@designos/integrations-storage";
import type { Response } from "express";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { STORAGE } from "../tokens.js";

const view = z.object({
  /** The workspace's name, which is set in type where there is no logo. */
  name: z.string(),
  letterhead: letterheadSchema,
  logo: z.object({ contentType: z.enum(LOGO_TYPES), bytes: z.number().int(), sha256: z.string() }).nullable(),
});
type View = z.infer<typeof view>;

const EXTENSION = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;

/** What the settings hold about the letterhead and its logo, with the defaults where nothing is set. */
export async function readLetterhead(
  tx: TenantTx,
): Promise<{ letterhead: LetterheadSettings; logo: LetterheadLogo | null }> {
  const rows = await tx.tenant_settings.findMany({
    where: { key: { in: [LETTERHEAD_KEY, LETTERHEAD_LOGO_KEY] } },
    select: { key: true, value: true },
  });
  const value = (key: string): unknown => rows.find((row) => row.key === key)?.value;
  const letterhead = letterheadSchema.safeParse(value(LETTERHEAD_KEY));
  const logo = letterheadLogoSchema.safeParse(value(LETTERHEAD_LOGO_KEY));
  return {
    letterhead: letterhead.success ? letterhead.data : EMPTY_LETTERHEAD,
    logo: logo.success ? logo.data : null,
  };
}

/**
 * The letterhead of a workspace's documents (Phase 2 S8): two colours, where to reach the firm, who signs, and a
 * logo. Everyone in the workspace can read it (it is on every quote they print); whoever looks after the
 * workspace's settings changes it. The logo is kept in the object store; the settings only remember where.
 */
@ApiTags("letterhead")
@Controller("letterhead")
export class LetterheadController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(STORAGE) private readonly storage: ObjectStore,
  ) {}

  private async view(tx: TenantTx): Promise<View> {
    const tenantId = requestContext.requireTenant().id;
    const tenant = await tx.tenants.findUnique({ where: { id: tenantId }, select: { name: true } });
    const { letterhead, logo } = await readLetterhead(tx);
    return {
      name: tenant?.name ?? "",
      letterhead,
      logo: logo ? { contentType: logo.contentType, bytes: logo.bytes, sha256: logo.sha256 } : null,
    };
  }

  private async set(tx: TenantTx, key: string, value: Record<string, string | number | null>): Promise<void> {
    const ctx = requestContext.require();
    const tenantId = requestContext.requireTenant().id;
    await tx.tenant_settings.upsert({
      where: { tenant_id_key: { tenant_id: tenantId, key } },
      update: { value },
      create: { tenant_id: tenantId, key, value, created_by: ctx.principal?.userId ?? null },
      select: { id: true },
    });
  }

  /** Removes a file from the store; a store that cannot be reached leaves a file nobody points at, not an error. */
  private async discard(key: string | undefined): Promise<void> {
    if (!key) return;
    await this.storage.delete(key).catch(() => undefined);
  }

  @RequirePermissions("tenant.settings.read")
  @Get()
  @ApiZodResponse(200, view)
  get(): Promise<View> {
    return this.tdb.run((tx) => this.view(tx));
  }

  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "letterhead", captureResult: true })
  @Put()
  @ApiZodBody(letterheadSchema)
  @ApiZodResponse(200, view)
  save(@ZodBody(letterheadSchema) body: LetterheadSettings): Promise<View> {
    return this.tdb.run(async (tx) => {
      await this.set(tx, LETTERHEAD_KEY, body);
      return this.view(tx);
    });
  }

  /**
   * Takes a logo: a PNG, JPEG or WebP picture of at most half a megabyte. What it is is read from its first bytes,
   * whatever it claims to be; an SVG, which can carry scripts, is refused.
   */
  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "letterhead" })
  @Put("logo")
  @ApiZodBody(logoUploadSchema)
  @ApiZodResponse(200, view)
  async saveLogo(@ZodBody(logoUploadSchema) body: z.infer<typeof logoUploadSchema>): Promise<View> {
    const tenantId = requestContext.requireTenant().id;
    const bytes = new Uint8Array(Buffer.from(body.data, "base64"));
    const kind = sniffLogoType(bytes);
    if (bytes.length === 0 || bytes.length > LOGO_MAX_BYTES || kind === null || kind !== body.contentType) {
      throw new BadRequestException({
        code: "logo_invalid",
        message: "A logo is a PNG, JPEG or WebP picture of at most 500 KB",
      });
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const key = `tenants/${tenantId}/letterhead/logo-${sha256.slice(0, 16)}.${EXTENSION[kind]}`;
    try {
      await this.storage.put(key, bytes, kind);
    } catch {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The logo could not be stored right now. Please try again in a moment.",
      });
    }
    let before: string | undefined;
    const result = await this.tdb.run(async (tx) => {
      before = (await readLetterhead(tx)).logo?.key;
      await this.set(tx, LETTERHEAD_LOGO_KEY, { key, sha256, contentType: kind, bytes: bytes.length });
      return this.view(tx);
    });
    if (before !== key) await this.discard(before);
    return result;
  }

  @RequirePermissions("tenant.settings.update")
  @AuditEntity({ type: "letterhead" })
  @Delete("logo")
  @HttpCode(200)
  @ApiZodResponse(200, view)
  async removeLogo(): Promise<View> {
    let before: string | undefined;
    const result = await this.tdb.run(async (tx) => {
      before = (await readLetterhead(tx)).logo?.key;
      await tx.tenant_settings.deleteMany({ where: { key: LETTERHEAD_LOGO_KEY } });
      return this.view(tx);
    });
    await this.discard(before);
    return result;
  }

  /** The logo itself, for showing it where the letterhead is set up. */
  @RequirePermissions("tenant.settings.read")
  @Get("logo")
  @ApiProduces("image/png", "image/jpeg", "image/webp")
  @ApiResponse({ status: 200, description: "The logo" })
  async logo(@Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { logo } = await this.tdb.run((tx) => readLetterhead(tx));
    if (!logo) throw new NotFoundException({ code: "not_found", message: "The workspace has no logo" });
    const file = await this.storage.get(logo.key).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The logo cannot be read right now",
      });
    });
    if (!file) throw new NotFoundException({ code: "not_found", message: "The logo is no longer there" });
    res.setHeader("Content-Type", logo.contentType);
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }
}
