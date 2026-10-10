import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Post,
  Req,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { createPowChallenge, verifyPowSolution } from "@designos/auth";
import { CONSENT_TEXT_VERSIONS, LEAD_PROPERTY_TYPES } from "@designos/config";
import {
  assignLead,
  notifyLeadAssigned,
  captchaKey,
  captureSettings,
  crmSettings,
  firstResponseDue,
  getPipeline,
  type TenantTx,
} from "@designos/db";
import type { Request } from "express";
import { z } from "zod";
import { Public } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { toE164 } from "../common/phone.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { RATE_LIMITER } from "../tokens.js";
import type { RateLimiter } from "./rate-limiter.js";

const text = (max: number) => z.string().trim().min(1).max(max);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());

const enquiryBody = z
  .object({
    name: text(200),
    phone: optional(z.string().trim().max(32)),
    email: optional(z.email().max(254)),
    propertyType: optional(z.enum(LEAD_PROPERTY_TYPES)),
    locality: optional(text(120)),
    city: optional(text(120)),
    message: optional(text(2000)),
    /** "You may send me news and offers": recorded as a consent of its own, never assumed. */
    marketingConsent: z.boolean().default(false),
    locale: z.enum(["en", "ta", "hi", "ar"]).default("en"),
    /** True when the form was shown inside the firm's own website. */
    embedded: z.boolean().default(false),
    /** The solved proof of work. */
    captcha: z.string().min(1).max(2000),
    /** A field people never see. Whatever fills it in is not a person. */
    website: z.string().max(500).optional(),
  })
  .strict()
  .refine((b) => Boolean(b.phone) || Boolean(b.email), {
    message: "Give a phone number or an e-mail address",
    path: ["phone"],
  });

const formResponse = z.object({
  workspace: z.string(),
  defaultLocale: z.string(),
  /** Websites that may show the form inside their own pages. */
  embedOrigins: z.array(z.string()),
  marketingConsentVersion: z.string(),
});
const challengeResponse = z.object({
  algorithm: z.literal("SHA-256"),
  challenge: z.string(),
  salt: z.string(),
  signature: z.string(),
  maxNumber: z.number().int(),
});

/** Enquiries one address may send to one workspace, and how long a captcha solution stays known. */
const LIMIT = { enquiries: 5, windowSeconds: 600, challenges: 60 };

/**
 * The public enquiry form of a workspace (PRD M1 "website forms, embeddable widget"). No sign-in: these routes are
 * the only ones a visitor reaches. A workspace that has not switched its form on does not exist as far as they
 * are concerned. An enquiry needs a solved proof of work (used once), stays under a rate limit per address, and
 * becomes a lead like any other: assigned by the workspace's rules, with its first-response timer running.
 */
@ApiTags("public")
@Controller("public")
export class PublicEnquiryController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  private async enabled(tx: TenantTx): Promise<{ embedOrigins: string[] }> {
    const settings = await captureSettings(tx);
    if (!settings.enabled) throw new NotFoundException({ code: "not_found", message: "Not found" });
    return settings;
  }

  /** The web app passes the visitor's address on; the API itself is never reachable from outside. */
  private address(req: Request, forwarded: string | undefined): string {
    const first = (forwarded ?? req.ip ?? "").split(",")[0]?.trim().slice(0, 64) ?? "";
    return first === "" ? "unknown" : first;
  }

  private tooMany(): never {
    throw new HttpException(
      { code: "rate_limited", message: "Too many requests. Please try again in a few minutes." },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** What the form page needs to render: the workspace's name and language, and who may embed the form. */
  @Public()
  @Get("enquiry-form")
  @ApiZodResponse(200, formResponse)
  form(): Promise<z.infer<typeof formResponse>> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const settings = await this.enabled(tx);
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { name: true, default_locale: true },
      });
      return {
        workspace: tenant?.name ?? "",
        defaultLocale: tenant?.default_locale ?? "en",
        embedOrigins: settings.embedOrigins,
        marketingConsentVersion: CONSENT_TEXT_VERSIONS.marketing_email,
      };
    });
  }

  /** A fresh proof-of-work challenge for one submission. */
  @Public()
  @Get("enquiry-challenge")
  @ApiZodResponse(200, challengeResponse)
  async challenge(
    @Req() req: Request,
    @Headers("x-client-ip") forwarded: string | undefined,
  ): Promise<z.infer<typeof challengeResponse>> {
    const tenantId = requestContext.requireTenant().id;
    const ip = this.address(req, forwarded);
    if (!(await this.limiter.hit(`challenge:${tenantId}:${ip}`, LIMIT.challenges, LIMIT.windowSeconds)))
      this.tooMany();
    return this.tdb.run(async (tx) => {
      await this.enabled(tx);
      return createPowChallenge({ key: await captchaKey(tx, tenantId) });
    });
  }

  @Public()
  @AuditEntity({ type: "lead" })
  @Post("enquiries")
  @ApiZodBody(enquiryBody)
  async enquire(
    @Req() req: Request,
    @Headers("x-client-ip") forwarded: string | undefined,
    @ZodBody(enquiryBody) body: z.infer<typeof enquiryBody>,
  ): Promise<{ id: string | null }> {
    const tenantId = requestContext.requireTenant().id;
    const ip = this.address(req, forwarded);
    return this.tdb.run(async (tx) => {
      await this.enabled(tx);
      // A filled-in trap field gets the same answer as a real enquiry, and nothing is saved.
      if (body.website) return { id: null };
      if (!(await this.limiter.hit(`enquiry:${tenantId}:${ip}`, LIMIT.enquiries, LIMIT.windowSeconds)))
        this.tooMany();
      const verdict = verifyPowSolution(body.captcha, { key: await captchaKey(tx, tenantId) });
      const fresh =
        verdict.ok &&
        (await this.limiter.once(
          `captcha:${verdict.id}`,
          Math.max(1, Math.ceil((verdict.expiresAt.getTime() - Date.now()) / 1000)),
        ));
      if (!verdict.ok || !fresh) {
        throw new BadRequestException({
          code: "captcha_failed",
          message: "The check that you are not a robot did not pass. Please try again.",
          details: { reason: verdict.ok ? "used" : verdict.reason },
        });
      }

      const tenant = await tx.tenants.findUnique({ where: { id: tenantId }, select: { region: true } });
      let phone: string | null = null;
      if (body.phone) {
        phone = toE164(body.phone, tenant?.region.trim() ?? "");
        if (!phone) {
          throw new BadRequestException({
            code: "invalid_phone",
            message: "Enter a valid phone number, with the country code if it is outside this country",
            details: { field: "phone" },
          });
        }
      }
      const source = body.embedded ? "widget" : "website";
      const first = (await getPipeline(tx, tenantId)).stages.find((s) => s.kind === "open");
      if (!first) throw new Error("The pipeline has no open stage");
      const owner = await assignLead(tx, tenantId, {
        source,
        city: body.city ?? null,
        locality: body.locality ?? null,
      });
      const lead = await tx.leads.create({
        data: {
          tenant_id: tenantId,
          stage_id: first.id,
          name: body.name,
          phone,
          email: body.email?.toLowerCase() ?? null,
          source,
          property_type: body.propertyType ?? null,
          locality: body.locality ?? null,
          city: body.city ?? null,
          notes: body.message ?? null,
          owner_user_id: owner,
          first_response_due_at: firstResponseDue(await crmSettings(tx, tenantId), new Date()),
        },
        select: { id: true },
      });
      if (owner) await notifyLeadAssigned(tx, { leadId: lead.id, userId: owner, byUserId: null });
      if (body.marketingConsent) {
        await tx.consents.create({
          data: {
            tenant_id: tenantId,
            subject_kind: "visitor",
            subject_ref: `lead:${lead.id}`,
            purpose: "marketing_email",
            decision: "granted",
            text_version: CONSENT_TEXT_VERSIONS.marketing_email,
            locale: body.locale,
          },
          select: { id: true },
        });
      }
      return { id: lead.id };
    });
  }
}
