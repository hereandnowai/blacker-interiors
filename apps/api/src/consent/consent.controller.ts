import { BadRequestException, Controller, Get, Inject, Post, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  CONSENT_DECISIONS,
  CONSENT_PURPOSES,
  CONSENT_TEXT_VERSIONS,
  isConsentPurpose,
  type ConsentPurpose,
} from "@designos/config";
import { isLocale } from "@designos/i18n";
import { z } from "zod";
import { RequirePermissions, TenantMember } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const recordBody = z
  .object({
    purpose: z.enum(CONSENT_PURPOSES),
    decision: z.enum(CONSENT_DECISIONS),
    /** Must equal the current text version: a decision about outdated text is rejected, never silently stored. */
    textVersion: z.string().min(1).max(64),
    locale: z.string().refine(isLocale, "unsupported locale"),
    /** AI providers the user was told about (only for ai_free_tier_data_use). */
    providers: z
      .array(z.enum(["groq", "google-ai-studio"]))
      .max(4)
      .default([]),
  })
  .strict();

const myConsents = z.object({
  currentVersions: z.record(z.string(), z.string()),
  items: z.array(
    z.object({
      purpose: z.enum(CONSENT_PURPOSES),
      decision: z.enum(CONSENT_DECISIONS),
      textVersion: z.string(),
      current: z.boolean(),
      recordedAt: z.iso.datetime(),
    }),
  ),
});

const listQuery = z.object({
  purpose: z.enum(CONSENT_PURPOSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Consent records (PRD 4.3): who decided what, about which text version, in which language, and when. Append-only. */
@ApiTags("consent")
@Controller("consents")
export class ConsentController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  @TenantMember()
  @AuditEntity({ type: "consent" })
  @Post()
  @ApiZodBody(recordBody)
  async record(@ZodBody(recordBody) body: z.infer<typeof recordBody>): Promise<{ id: string }> {
    if (body.textVersion !== CONSENT_TEXT_VERSIONS[body.purpose]) {
      throw new BadRequestException({
        code: "stale_consent_text",
        message: "The text you saw is out of date. Reload and try again.",
        details: { current: CONSENT_TEXT_VERSIONS[body.purpose] },
      });
    }
    if (body.providers.length > 0 && body.purpose !== "ai_free_tier_data_use") {
      throw new BadRequestException({
        code: "validation_failed",
        message: "providers only apply to AI consent",
      });
    }
    const ctx = requestContext.require();
    const tenantId = requestContext.requireTenant().id;
    const userId = ctx.principal?.userId ?? "";
    const row = await this.tdb.run((tx) =>
      tx.consents.create({
        data: {
          tenant_id: tenantId,
          subject_kind: "user",
          subject_ref: userId,
          purpose: body.purpose,
          decision: body.decision,
          text_version: body.textVersion,
          locale: body.locale,
          providers: body.providers,
          created_by: userId,
        },
        select: { id: true },
      }),
    );
    return { id: row.id };
  }

  /** The caller's latest decision per purpose, and whether it is still valid for the current text version. */
  @TenantMember()
  @Get("mine")
  @ApiZodResponse(200, myConsents)
  async mine(): Promise<z.infer<typeof myConsents>> {
    const userId = requestContext.require().principal?.userId ?? "";
    const rows = await this.tdb.run((tx) =>
      tx.consents.findMany({
        where: { subject_kind: "user", subject_ref: userId },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        select: { purpose: true, decision: true, text_version: true, created_at: true },
      }),
    );
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!latest.has(r.purpose)) latest.set(r.purpose, r);
    const items = [...latest.values()]
      .filter((r): r is typeof r & { purpose: ConsentPurpose } => isConsentPurpose(r.purpose))
      .map((r) => ({
        purpose: r.purpose,
        decision: r.decision as "granted" | "declined" | "withdrawn",
        textVersion: r.text_version,
        current: r.decision === "granted" && r.text_version === CONSENT_TEXT_VERSIONS[r.purpose],
        recordedAt: r.created_at.toISOString(),
      }));
    return { currentVersions: { ...CONSENT_TEXT_VERSIONS }, items };
  }

  @RequirePermissions("consent.read")
  @Get()
  async list(@Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>): Promise<{
    items: {
      id: string;
      subjectKind: string;
      subjectRef: string;
      purpose: string;
      decision: string;
      textVersion: string;
      locale: string;
      providers: string[];
      recordedAt: string;
    }[];
  }> {
    const rows = await this.tdb.run((tx) =>
      tx.consents.findMany({
        where: q.purpose ? { purpose: q.purpose } : {},
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        take: q.limit,
      }),
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        subjectKind: r.subject_kind,
        subjectRef: r.subject_ref,
        purpose: r.purpose,
        decision: r.decision,
        textVersion: r.text_version,
        locale: r.locale,
        providers: r.providers,
        recordedAt: r.created_at.toISOString(),
      })),
    };
  }
}
