import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import { createPowChallenge, verifyPowSolution } from "@designos/auth";
import { indicativeBudget } from "@designos/calc";
import {
  BUDGET_TIERS,
  CONSENT_TEXT_VERSIONS,
  DESIGN_STYLES,
  finishIntakeSchema,
  INTAKE_VISIT_DAYS,
  INTAKE_ROOM_SOURCES,
  intakeRoomsSchema,
  intakeUploadKey,
  planCropSchema,
  sniffUploadType,
  startIntakeSchema,
  STYLE_PALETTES,
  UPLOAD_MAX_BYTES,
  type Env,
  type FinishIntakeInput,
  type IntakeRoomsInput,
  type PlanCrop,
  type StartIntakeInput,
} from "@designos/config";
import {
  assignLead,
  captchaKey,
  createPlanIntake,
  createPlanReading,
  crmSettings,
  deletePlanReadings,
  findAiJob,
  findPlanIntake,
  findPlanReadings,
  finishPlanIntake,
  finishPlanRead,
  firstResponseDue,
  getPipeline,
  intakeSettings,
  notifyLeadAssigned,
  setIntakeReading,
  setIntakeRooms,
  startPlanRead,
  type PlanIntakeRow,
  type PlanReadingRow,
  type TenantTx,
} from "@designos/db";
import {
  areaIn,
  checkReading,
  LENGTH_UNITS,
  parsePlanReading,
  readRoomList,
  ROOM_TYPES,
  type LengthUnit,
} from "@designos/floorplan";
import { LOCALES, type Locale } from "@designos/i18n/locales";
import type { ObjectStore } from "@designos/integrations-storage";
import type { IndicativeDeckInput } from "@designos/pdf-templates";
import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { AiJobs, countryOf } from "../ai/ai-jobs.service.js";
import { Public } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { toE164 } from "../common/phone.js";
import { PrintedDocuments, printedFileName } from "../common/printed-documents.js";
import { ZodValidationPipe } from "../common/zod.js";
import { PLAN_READ_PROMPT } from "../floorplan/plan-readings.controller.js";
import type { JobQueue } from "../imports/job-queue.js";
import { readLetterhead } from "../letterhead/letterhead.controller.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { ENV, JOB_QUEUE, RATE_LIMITER, STORAGE } from "../tokens.js";
import type { RateLimiter } from "./rate-limiter.js";

const idParam = new ZodValidationPipe(z.uuid());

/** Visits one address may start, plans it may send in a day, and how many captcha challenges it may ask for. */
const LIMIT = { starts: 10, windowSeconds: 600, challenges: 60, pictures: 5, daySeconds: 86_400 };

const formResponse = z.object({
  workspace: z.string(),
  defaultLocale: z.string(),
  /** Whether a plan can be sent to be read. When not, the visitor types the rooms: the page works either way. */
  ai: z.boolean(),
  /** The version of the notice about AI that the visitor is shown and answers. */
  noticeVersion: z.string(),
  roomTypes: z.array(z.enum(ROOM_TYPES)),
  styles: z.array(z.object({ key: z.enum(DESIGN_STYLES), palette: z.array(z.string()) })),
  tiers: z.array(z.enum(BUDGET_TIERS)),
  lengthUnit: z.enum(LENGTH_UNITS),
  areaUnit: z.enum(["sqft", "sqm"]),
  currency: z.string(),
});
const challengeResponse = z.object({
  algorithm: z.literal("SHA-256"),
  challenge: z.string(),
  salt: z.string(),
  signature: z.string(),
  maxNumber: z.number().int(),
});
const moneyRange = z.object({ from: z.number().int(), to: z.number().int() });
const intakeView = z.object({
  id: z.uuid(),
  /**
   * Where the visit stands. `plan`: send a plan, or type the rooms. `preparing`: the plan is being covered.
   * `ready`: it can be read now. `reading`: AI is reading it. `rooms`: the visitor checks or types the rooms.
   * `details`: the rooms are settled; a style, a budget and who they are remain. `done`: the deck was asked for.
   */
  step: z.enum(["plan", "preparing", "ready", "reading", "rooms", "details", "done"]),
  ai: z.boolean(),
  /** Why the rooms are typed by hand, when a plan was sent and could not be read. */
  byHand: z.string().nullable(),
  rooms: z
    .object({
      rows: z.array(z.object({ name: z.string(), type: z.string(), width: z.string(), length: z.string() })),
      unsure: z.array(z.number().int()),
      from: z.enum(INTAKE_ROOM_SOURCES).nullable(),
    })
    .nullable(),
  /** After the end: the range that was worked out, in minor units, and the deck. */
  budget: z.object({ currency: z.string(), total: moneyRange.nullable() }).nullable(),
  deck: z.object({ status: z.enum(["pending", "ready", "failed"]) }).nullable(),
});
type IntakeView = z.infer<typeof intakeView>;

const notFound = (): NotFoundException => new NotFoundException({ code: "not_found", message: "Not found" });
const sha256 = (text: string | Uint8Array): string => createHash("sha256").update(text).digest("hex");
const UNIT_WORDS: Record<LengthUnit, string> = {
  ft: "feet and inches",
  in: "inches",
  m: "metres",
  cm: "centimetres",
  mm: "millimetres",
};

/**
 * "Upload a plan, get an indicative deck": the public page of a workspace (PRD 8, the self-serve generator;
 * Phase 3 S14). No sign-in: these routes and the enquiry form's are the only ones a visitor reaches, and a
 * workspace that has not switched the page on does not exist as far as they are concerned.
 *
 * A visit starts with a solved proof of work and the visitor's answer to the notice about AI. Then either a
 * picture of the plan, which is covered on our own server before AI may read its rooms (Groq only, never
 * Google, for a visitor), or the rooms typed by hand: when the notice is declined, AI is not on, the covering
 * is unsure of itself or nobody answers, the page goes on with typed rooms. The visitor settles the rooms, picks a
 * style and a budget tier and says who they are. The end is a lead in the pipeline and a deck that says
 * "Indicative" on every sheet, with a budget as a range worked out from the rooms' areas and the workspace's
 * own rates by plain arithmetic.
 */
@ApiTags("public")
@Controller("public")
export class PublicIntakeController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter,
    @Inject(STORAGE) private readonly storage: ObjectStore,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(ENV) private readonly env: Env,
    @Inject(AiJobs) private readonly ai: AiJobs,
    @Inject(PrintedDocuments) private readonly printed: PrintedDocuments,
  ) {}

  private address(req: Request, forwarded: string | undefined): string {
    const first = (forwarded ?? req.ip ?? "").split(",")[0]?.trim().slice(0, 64) ?? "";
    return first === "" ? "unknown" : first;
  }

  private tooMany(): never {
    throw new HttpException(
      { code: "rate_limited", message: "Too many requests. Please try again later." },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** The workspace as the page needs it; "not found" when the page is not switched on. */
  private async workspace(tx: TenantTx) {
    const settings = await intakeSettings(tx);
    if (!settings.enabled) throw notFound();
    const tenant = await tx.tenants.findUnique({ where: { id: requestContext.requireTenant().id } });
    if (!tenant) throw notFound();
    return {
      settings,
      tenant,
      lengthUnit: LENGTH_UNITS.find((unit) => unit === tenant.length_unit) ?? "mm",
      areaUnit: tenant.area_unit === "sqm" ? ("sqm" as const) : ("sqft" as const),
      currency: tenant.base_currency.trim(),
      // Whether a plan may be sent to be read at all: covering and AI are both there, and on for this workspace.
      ai:
        tenant.ai_enabled &&
        tenant.ai_policy !== "off" &&
        Boolean(this.env.AI_WORKER_TOKEN) &&
        this.env.OCR_PROVIDER !== "off",
    };
  }

  /** The visit, if the secret shown is its own; otherwise "not found", as for a visit that never was. */
  private async visit(tx: TenantTx, id: string, token: string | undefined): Promise<PlanIntakeRow> {
    const row =
      token && token.length <= 200 ? await findPlanIntake(tx, { id, tokenHash: sha256(token) }) : null;
    if (!row) throw notFound();
    // A visit that was not finished can be picked up for as long as the visitor's cookie lives; after that it is
    // as if it had never been, and the worker removes it with the plan that was sent.
    if (!row.finishedAt && Date.now() - row.createdAt.getTime() > INTAKE_VISIT_DAYS * 86_400_000)
      throw notFound();
    return row;
  }

  /** Brings the visit's reading up to date with its AI job, as for a reading of staff. */
  private async settle(tx: TenantTx, reading: PlanReadingRow): Promise<PlanReadingRow> {
    if (reading.status !== "reading" || !reading.aiJobId) return reading;
    const job = await findAiJob(tx, reading.aiJobId);
    if (job && (job.status === "waiting" || job.status === "running")) return reading;
    const rooms = job?.status === "done" ? parsePlanReading(job.result) : null;
    await finishPlanRead(
      tx,
      rooms
        ? { id: reading.id, rooms }
        : { id: reading.id, reason: job?.status === "done" ? "invalid_answer" : (job?.reason ?? "failed") },
    );
    const [now] = await findPlanReadings(tx, { id: reading.id });
    return now ?? reading;
  }

  private async view(
    tx: TenantTx,
    row: PlanIntakeRow,
    o: { ai: boolean; lengthUnit: LengthUnit; currency: string },
  ) {
    const [found] = row.readingId ? await findPlanReadings(tx, { id: row.readingId }) : [];
    const reading = found ? await this.settle(tx, found) : null;
    const read = reading?.status === "read" ? parsePlanReading(reading.rooms) : null;
    const checked = read ? checkReading(read, o.lengthUnit) : null;
    const step: IntakeView["step"] = row.finishedAt
      ? "done"
      : row.rooms
        ? "details"
        : !reading
          ? "plan"
          : reading.status === "waiting"
            ? "preparing"
            : reading.status === "ready"
              ? "ready"
              : reading.status === "reading"
                ? "reading"
                : "rooms";
    const byHand =
      !reading || row.rooms || reading.status === "read" || step !== "rooms"
        ? null
        : reading.status === "review"
          ? "needs_a_person"
          : (reading.reason ?? "failed");
    const budget = row.budget as { currency?: string; total?: { from: number; to: number } | null } | null;
    const document = row.documentId
      ? await this.printed.find(tx, "indicative_deck", row.id, row.documentId)
      : null;
    const result: IntakeView = {
      id: row.id,
      step,
      ai: o.ai && row.consent === "granted",
      byHand,
      rooms: row.rooms
        ? { rows: row.rooms, unsure: [], from: row.roomsFrom }
        : checked
          ? { rows: checked.rows, unsure: checked.unsure, from: null }
          : null,
      budget: budget ? { currency: budget.currency ?? o.currency, total: budget.total ?? null } : null,
      deck: document ? { status: document.status } : null,
    };
    return result;
  }

  /** What the page needs to draw itself. */
  @Public()
  @Get("intake-form")
  @ApiZodResponse(200, formResponse)
  form(): Promise<z.infer<typeof formResponse>> {
    return this.tdb.run(async (tx) => {
      const w = await this.workspace(tx);
      return {
        workspace: w.tenant.name,
        defaultLocale: w.tenant.default_locale,
        ai: w.ai,
        noticeVersion: CONSENT_TEXT_VERSIONS.ai_free_tier_data_use,
        roomTypes: [...ROOM_TYPES],
        styles: DESIGN_STYLES.map((key) => ({ key, palette: [...STYLE_PALETTES[key]] })),
        tiers: [...BUDGET_TIERS],
        lengthUnit: w.lengthUnit,
        areaUnit: w.areaUnit,
        currency: w.currency,
      };
    });
  }

  /** A fresh proof-of-work challenge for one start. */
  @Public()
  @Get("intake-challenge")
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
      await this.workspace(tx);
      return createPowChallenge({ key: await captchaKey(tx, tenantId) });
    });
  }

  /**
   * Starts a visit. The answer carries the visit's secret, once: every later call shows it. The visitor's answer
   * to the notice about AI is recorded as a consent of its own, accepted or not.
   */
  @Public()
  @AuditEntity({ type: "plan_intake" })
  @Post("intakes")
  @ApiZodBody(startIntakeSchema)
  async start(
    @Req() req: Request,
    @Headers("x-client-ip") forwarded: string | undefined,
    @Headers("x-actor-country") country: string | undefined,
    @ZodBody(startIntakeSchema) body: StartIntakeInput,
  ): Promise<{ id: string | null; token: string | null }> {
    const tenantId = requestContext.requireTenant().id;
    const ip = this.address(req, forwarded);
    return this.tdb.run(async (tx) => {
      await this.workspace(tx);
      // A filled-in trap field gets an answer that leads nowhere, and nothing is saved.
      if (body.website) return { id: null, token: null };
      if (!(await this.limiter.hit(`intake:${tenantId}:${ip}`, LIMIT.starts, LIMIT.windowSeconds)))
        this.tooMany();
      const verdict = verifyPowSolution(body.captcha, { key: await captchaKey(tx, tenantId) });
      const fresh =
        verdict.ok &&
        (await this.limiter.once(
          `captcha:${verdict.id}`,
          Math.max(1, Math.ceil((verdict.expiresAt.getTime() - Date.now()) / 1000)),
        ));
      if (!verdict.ok || !fresh)
        throw new BadRequestException({
          code: "captcha_failed",
          message: "The check that you are not a robot did not pass. Please try again.",
        });
      const token = randomBytes(24).toString("base64url");
      const row = await createPlanIntake(tx, {
        tenantId,
        tokenHash: sha256(token),
        locale: body.locale,
        consent: body.consent,
        actorCountry: countryOf(country),
      });
      await tx.consents.create({
        data: {
          tenant_id: tenantId,
          subject_kind: "visitor",
          subject_ref: `intake:${row.id}`,
          purpose: "ai_free_tier_data_use",
          decision: body.consent,
          text_version: CONSENT_TEXT_VERSIONS.ai_free_tier_data_use,
          locale: body.locale,
          // A visitor's plan is only ever read by Groq (PRD 7.3).
          providers: ["groq"],
        },
        select: { id: true },
      });
      return { id: row.id, token };
    });
  }

  /** The visit as it stands. The page asks again while something is being prepared or read. */
  @Public()
  @Get("intakes/:id")
  @ApiZodResponse(200, intakeView)
  state(@Param("id", idParam) id: string, @Headers("x-intake-token") token?: string): Promise<IntakeView> {
    return this.tdb.run(async (tx) => {
      const w = await this.workspace(tx);
      return this.view(tx, await this.visit(tx, id, token), w);
    });
  }

  /**
   * The visitor's plan: a JPEG or a PNG as the body of the request, and in `X-Crop` the part of it they kept.
   * Only for a visitor who accepted the notice, where a plan can be read at all, and a few a day from one
   * address. The picture is covered on our own server before anything else happens to it; a plan sent again
   * takes the place of the one before.
   */
  @Public()
  @AuditEntity({ type: "plan_intake" })
  @Post("intakes/:id/picture")
  @HttpCode(202)
  @ApiZodResponse(202, intakeView, "Accepted")
  async picture(
    @Req() req: Request,
    @Param("id", idParam) id: string,
    @Body() body: unknown,
    @Headers("x-intake-token") token: string | undefined,
    @Headers("x-crop") rawCrop: string | undefined,
    @Headers("x-client-ip") forwarded: string | undefined,
  ): Promise<IntakeView> {
    const tenantId = requestContext.requireTenant().id;
    if (!Buffer.isBuffer(body) || body.length === 0)
      throw new BadRequestException({
        code: "file_missing",
        message: "Send the picture as the body of the request",
      });
    if (body.length > UPLOAD_MAX_BYTES)
      throw new BadRequestException({ code: "file_too_large", message: "The picture is too large" });
    const type = sniffUploadType(body);
    if (type !== "image/jpeg" && type !== "image/png")
      throw new BadRequestException({ code: "file_kind", message: "The picture is a JPEG or a PNG" });
    let crop: PlanCrop | null = null;
    if (rawCrop) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawCrop);
      } catch {
        parsed = undefined;
      }
      const checked = planCropSchema.safeParse(parsed);
      if (!checked.success)
        throw new BadRequestException({
          code: "crop_invalid",
          message: "The kept part is not inside the picture",
        });
      crop = checked.data;
    }
    const before = await this.tdb.run(async (tx) => {
      const w = await this.workspace(tx);
      const row = await this.visit(tx, id, token);
      if (row.finishedAt)
        throw new ConflictException({ code: "intake_finished", message: "This visit is finished" });
      if (!w.ai || row.consent !== "granted")
        throw new ConflictException({
          code: "plan_not_read",
          message: "Plans are not read here: type the rooms",
        });
      return row;
    });
    if (
      !(await this.limiter.hit(
        `intake-plan:${tenantId}:${this.address(req, forwarded)}`,
        LIMIT.pictures,
        LIMIT.daySeconds,
      ))
    )
      this.tooMany();
    const key = intakeUploadKey(tenantId, id, type);
    // The file first, then the rows that point at it.
    await this.storage.put(key, body, type).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The picture cannot be kept right now. Please try again in a moment.",
      });
    });
    const { view, stale } = await this.tdb.run(async (tx) => {
      const w = await this.workspace(tx);
      const stale = before.readingId ? await this.replaceReading(tx, id, before.readingId) : [];
      const reading = await createPlanReading(tx, {
        tenantId,
        userId: null,
        floorPlanId: null,
        audience: "visitor",
        sourceKey: key,
        sourceType: type,
        sourceSha256: sha256(body),
        crop,
      });
      await setIntakeReading(tx, { id, readingId: reading.id });
      try {
        await this.queue.enqueue("plan-redact", { tenantId, readingId: reading.id });
      } catch {
        throw new ServiceUnavailableException({
          code: "queue_unavailable",
          message: "The picture cannot be worked on right now. Please try again in a moment.",
        });
      }
      const row = await this.visit(tx, id, token);
      return { view: await this.view(tx, row, w), stale };
    });
    for (const old of stale) await this.storage.delete(old).catch(() => undefined);
    return view;
  }

  /** Lets go of the visit's earlier reading, and says which stored copies went with it. */
  private async replaceReading(tx: TenantTx, intakeId: string, readingId: string): Promise<string[]> {
    await setIntakeReading(tx, { id: intakeId, readingId: null });
    return deletePlanReadings(tx, { id: readingId });
  }

  /**
   * Asks AI to read the rooms from the covered copy of the visitor's plan, once it is there. A visitor's plan is
   * read by Groq only. The answer is for the visitor to check; when nobody answers, they type the rooms.
   */
  @Public()
  @AuditEntity({ type: "plan_intake" })
  @Post("intakes/:id/read")
  @HttpCode(202)
  @ApiZodResponse(202, intakeView, "Accepted")
  async read(
    @Param("id", idParam) id: string,
    @Headers("x-intake-token") token?: string,
  ): Promise<IntakeView> {
    const { row, reading, w } = await this.tdb.run(async (tx) => {
      const w = await this.workspace(tx);
      const row = await this.visit(tx, id, token);
      const [reading] = row.readingId ? await findPlanReadings(tx, { id: row.readingId }) : [];
      return { row, reading, w };
    });
    if (reading?.status !== "ready" || !reading.coveredSha256 || row.consent !== "granted" || !w.ai)
      throw new ConflictException({
        code: "reading_wrong_state",
        message: "There is no covered copy to read yet",
      });
    const hint = `Where a size has no unit mark, plans here are usually in ${UNIT_WORDS[w.lengthUnit]}.`;
    const job = await this.ai.ask({
      task: "floorplan.read",
      audience: "visitor",
      promptVersion: PLAN_READ_PROMPT,
      input: { readingId: reading.id, hint },
      sameAs: { picture: reading.coveredSha256, hint },
      subject: { kind: "plan_reading", id: reading.id },
      actorCountry: row.actorCountry,
      // The visitor's own answer to the notice, recorded when the visit started.
      consented: true,
    });
    return this.tdb.run(async (tx) => {
      if (!(await startPlanRead(tx, { id: reading.id, aiJobId: job.id })))
        throw new ConflictException({
          code: "reading_wrong_state",
          message: "There is no covered copy to read yet",
        });
      return this.view(tx, row, w);
    });
  }

  /** The rooms as the visitor confirmed or typed them. What cannot be read is named line by line. */
  @Public()
  @AuditEntity({ type: "plan_intake" })
  @Put("intakes/:id/rooms")
  @ApiZodBody(intakeRoomsSchema)
  @ApiZodResponse(200, intakeView)
  rooms(
    @Param("id", idParam) id: string,
    @ZodBody(intakeRoomsSchema) body: IntakeRoomsInput,
    @Headers("x-intake-token") token?: string,
  ): Promise<IntakeView> {
    return this.tdb.run(async (tx) => {
      const w = await this.workspace(tx);
      const row = await this.visit(tx, id, token);
      if (row.finishedAt)
        throw new ConflictException({ code: "intake_finished", message: "This visit is finished" });
      const [reading] = row.readingId ? await findPlanReadings(tx, { id: row.readingId }) : [];
      const read = reading?.status === "read" ? parsePlanReading(reading.rooms) : null;
      // Bare numbers are read in the unit the drawing showed, if a plan was read and showed one.
      const bareUnit = read ? checkReading(read, w.lengthUnit).bareUnit : w.lengthUnit;
      const { problems } = readRoomList(body.rooms, bareUnit);
      if (problems.length > 0)
        throw new BadRequestException({
          code: "room_list_invalid",
          message: `Room ${String((problems[0]?.index ?? 0) + 1)}: ${problems[0]?.field ?? ""} ${problems[0]?.code ?? ""}`,
          details: problems,
        });
      await setIntakeRooms(tx, { id, rooms: body.rooms, from: read ? "ai" : "typed" });
      return this.view(tx, await this.visit(tx, id, token), w);
    });
  }

  /**
   * The end of a visit: a style, a budget tier and who the visitor is. A lead is made, assigned by the
   * workspace's rules like any other; the budget is worked out as a range from the rooms' areas and the
   * workspace's rates; and the "Indicative" deck is handed to the printer.
   */
  @Public()
  @AuditEntity({ type: "plan_intake" })
  @Post("intakes/:id/finish")
  @HttpCode(200)
  @ApiZodBody(finishIntakeSchema)
  @ApiZodResponse(200, intakeView)
  finish(
    @Param("id", idParam) id: string,
    @ZodBody(finishIntakeSchema) body: FinishIntakeInput,
    @Headers("x-intake-token") token?: string,
  ): Promise<IntakeView> {
    const tenantId = requestContext.requireTenant().id;
    return this.tdb.run(async (tx) => {
      const w = await this.workspace(tx);
      const row = await this.visit(tx, id, token);
      if (row.finishedAt) return this.view(tx, row, w);
      if (!row.rooms)
        throw new ConflictException({ code: "no_rooms", message: "The rooms are not settled yet" });
      const phone = toE164(body.phone, w.tenant.region.trim());
      if (!phone)
        throw new BadRequestException({
          code: "invalid_phone",
          message: "Enter a valid phone number, with the country code if it is outside this country",
          details: { field: "phone" },
        });
      const [reading] = row.readingId ? await findPlanReadings(tx, { id: row.readingId }) : [];
      const read = reading?.status === "read" ? parsePlanReading(reading.rooms) : null;
      const bareUnit = read ? checkReading(read, w.lengthUnit).bareUnit : w.lengthUnit;
      const { entries, problems } = readRoomList(row.rooms, bareUnit);
      if (problems.length > 0 || entries.length !== row.rooms.length)
        throw new ConflictException({ code: "no_rooms", message: "The rooms are not settled yet" });
      const areas = entries.map((entry) => BigInt(entry.widthUm) * BigInt(entry.lengthUm));
      const budget = indicativeBudget(
        entries.map((entry, i) => ({ key: String(i), type: entry.type, areaUm2: areas[i] ?? 0n })),
        { currency: w.currency, areaUnit: w.areaUnit, byRoomType: w.settings.rates[body.budgetTier] },
        {
          belowPercent: w.settings.belowPercent,
          abovePercent: w.settings.abovePercent,
          roundTo: w.settings.roundTo,
        },
      );
      const range = new Map(
        budget.lines.map((l) => [l.key, { from: Number(l.from.minor), to: Number(l.to.minor) }]),
      );
      const total =
        budget.lines.length > 0
          ? { from: Number(budget.total.from.minor), to: Number(budget.total.to.minor) }
          : null;

      const source = "self_serve";
      const first = (await getPipeline(tx, tenantId)).stages.find((s) => s.kind === "open");
      if (!first) throw new Error("The pipeline has no open stage");
      const owner = await assignLead(tx, tenantId, { source, city: body.city ?? null, locality: null });
      const totalArea = areaIn(
        areas.reduce((sum, a) => sum + a, 0n),
        w.areaUnit,
      );
      const lead = await tx.leads.create({
        data: {
          tenant_id: tenantId,
          stage_id: first.id,
          name: body.name,
          phone,
          email: body.email?.toLowerCase() ?? null,
          source,
          city: body.city ?? null,
          // What they asked for, for whoever calls them back. The amounts are on the deck, never here as a promise.
          notes: `Plan page: ${String(entries.length)} rooms, ${totalArea} ${w.areaUnit}; style ${body.style.replaceAll("_", " ")}; budget ${body.budgetTier}.`,
          owner_user_id: owner,
          first_response_due_at: firstResponseDue(await crmSettings(tx, tenantId), new Date()),
        },
        select: { id: true },
      });
      if (owner) await notifyLeadAssigned(tx, { leadId: lead.id, userId: owner, byUserId: null });
      if (body.marketingConsent)
        await tx.consents.create({
          data: {
            tenant_id: tenantId,
            subject_kind: "visitor",
            subject_ref: `lead:${lead.id}`,
            purpose: "marketing_email",
            decision: "granted",
            text_version: CONSENT_TEXT_VERSIONS.marketing_email,
            locale: row.locale,
          },
          select: { id: true },
        });

      const locale: Locale = LOCALES.find((l) => l === row.locale) ?? "en";
      const { letterhead, logo } = await readLetterhead(tx);
      const document: IndicativeDeckInput = {
        locale,
        letterhead: { name: w.tenant.name, logo: null, ...letterhead },
        name: body.name,
        madeOn: new Date().toISOString().slice(0, 10),
        style: body.style,
        palette: [...STYLE_PALETTES[body.style]],
        budgetTier: body.budgetTier,
        areaUnit: w.areaUnit,
        currency: w.currency,
        roomsFrom: row.roomsFrom ?? "typed",
        rooms: entries.map((entry, i) => ({
          name: entry.name,
          type: entry.type,
          size: `${row.rooms?.[i]?.width ?? ""} x ${row.rooms?.[i]?.length ?? ""}`,
          area: areaIn(areas[i] ?? 0n, w.areaUnit),
          range: range.get(String(i)) ?? null,
        })),
        totalArea,
        total,
      };
      const printed = await this.printed.request(tx, {
        kind: "indicative_deck",
        entityId: id,
        locale,
        input: { document, logo },
      });
      await finishPlanIntake(tx, {
        id,
        style: body.style,
        budgetTier: body.budgetTier,
        budget: {
          currency: w.currency,
          total,
          lines: [...range.entries()].map(([key, r]) => ({ key, ...r })),
        },
        leadId: lead.id,
        documentId: printed.id,
      });
      return this.view(tx, await this.visit(tx, id, token), w);
    });
  }

  /** The deck, once it is printed: the visitor's own copy. */
  @Public()
  @Get("intakes/:id/deck")
  @ApiProduces("application/pdf")
  @ApiResponse({ status: 200, description: "The indicative deck" })
  async deck(
    @Param("id", idParam) id: string,
    @Res({ passthrough: true }) res: Response,
    @Headers("x-intake-token") token?: string,
  ): Promise<StreamableFile> {
    const document = await this.tdb.run(async (tx) => {
      await this.workspace(tx);
      const row = await this.visit(tx, id, token);
      if (!row.documentId) throw notFound();
      return this.printed.find(tx, "indicative_deck", id, row.documentId);
    });
    return this.printed.send(
      res,
      document,
      printedFileName("indicative-proposal", document.locale, "proposal"),
    );
  }
}
