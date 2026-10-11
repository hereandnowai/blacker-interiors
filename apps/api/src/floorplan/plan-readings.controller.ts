import {
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  COVER_KINDS,
  coverBoxSchema,
  coverPlanReadingSchema,
  PLAN_READING_STATUSES,
  planCropSchema,
  REVIEW_REASONS,
  startPlanReadingSchema,
  type CoverPlanReadingInput,
  type Env,
  type StartPlanReadingInput,
} from "@designos/config";
import {
  coverPlanReading,
  createPlanReading,
  deletePlanReadings,
  findAiJob,
  findAttachments,
  findFloorPlans,
  findPlanReadings,
  findProjects,
  finishPlanRead,
  startPlanRead,
  type PlanReadingRow,
  type TenantTx,
} from "@designos/db";
import {
  checkReading,
  LENGTH_UNITS,
  parsePlanReading,
  ROOM_TYPES,
  type LengthUnit,
} from "@designos/floorplan";
import type { ObjectStore } from "@designos/integrations-storage";
import type { Response } from "express";
import { z } from "zod";
import { AiJobs, countryOf } from "../ai/ai-jobs.service.js";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import type { JobQueue } from "../imports/job-queue.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { ENV, JOB_QUEUE, STORAGE } from "../tokens.js";

const idParam = new ZodValidationPipe(z.uuid());

export const planReadingView = z.object({
  id: z.uuid(),
  floorPlanId: z.uuid().nullable(),
  /**
   * `waiting`: being worked on. `review`: a person must look at what is covered before anything may be sent.
   * `ready`: the covered copy is there. `reading`: AI was asked. `read`: the rooms are there. `by_hand` and
   * `failed`: the rooms are typed by hand, and `reason` says why.
   */
  status: z.enum(PLAN_READING_STATUSES),
  /** The picture as it was worked on; boxes are in its pixels. Null until the worker has been at it. */
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  crop: planCropSchema.nullable(),
  /** What the rules found, and what is covered now (a person may have changed it). */
  found: z.array(coverBoxSchema),
  boxes: z.array(coverBoxSchema),
  /** How many boxes of each kind are covered now. */
  covered: z.record(z.enum(COVER_KINDS), z.number().int()),
  confidence: z.number().int().nullable(),
  reviewWhy: z.enum(REVIEW_REASONS).nullable(),
  /** Whether a person has had their say on the boxes. */
  reviewed: z.boolean(),
  reason: z.string().nullable(),
  /** Whether the boxes can still be changed: not once the covered copy is on its way. */
  canCover: z.boolean(),
  /**
   * What AI read, as the room list a person checks and corrects before it becomes the plan: the lines, which of
   * them need a second look, and the unit bare numbers are read in. Null until something was read.
   */
  rooms: z
    .object({
      rows: z.array(
        z.object({ name: z.string(), type: z.enum(ROOM_TYPES), width: z.string(), length: z.string() }),
      ),
      unsure: z.array(z.number().int()),
      bareUnit: z.enum(LENGTH_UNITS),
    })
    .nullable(),
});
export type PlanReadingView = z.infer<typeof planReadingView>;

/** The prompt and its version for reading a plan's rooms (`packages/ai/prompts`). */
export const PLAN_READ_PROMPT = "floorplan-read.v1";

const UNIT_WORDS: Record<LengthUnit, string> = {
  ft: "feet and inches",
  in: "inches",
  m: "metres",
  cm: "centimetres",
  mm: "millimetres",
};

export function toPlanReadingView(
  row: PlanReadingRow,
  canWrite: boolean,
  workspaceUnit: LengthUnit = "mm",
): PlanReadingView {
  const read = row.status === "read" ? parsePlanReading(row.rooms) : null;
  const checked = read ? checkReading(read, workspaceUnit) : null;
  const covered: Partial<Record<(typeof COVER_KINDS)[number], number>> = {};
  for (const box of row.boxes) covered[box.kind] = (covered[box.kind] ?? 0) + 1;
  return {
    id: row.id,
    floorPlanId: row.floorPlanId,
    status: row.status,
    width: row.width,
    height: row.height,
    crop: row.crop,
    found: row.found,
    boxes: row.boxes,
    covered: covered as Record<(typeof COVER_KINDS)[number], number>,
    confidence: row.confidence,
    reviewWhy: row.reviewWhy,
    reviewed: row.reviewedAt !== null,
    reason: row.reason,
    canCover: canWrite && (row.status === "review" || row.status === "ready") && row.preparedKey !== null,
    rooms: checked
      ? {
          rows: checked.rows.map((r) => ({ ...r, type: ROOM_TYPES.find((t) => t === r.type) ?? "other" })),
          unsure: checked.unsure,
          bareUnit: checked.bareUnit,
        }
      : null,
  };
}

const notFound = (what = "Reading"): NotFoundException =>
  new NotFoundException({ code: "not_found", message: `${what} not found` });
const storeDown = (): ServiceUnavailableException =>
  new ServiceUnavailableException({
    code: "storage_unavailable",
    message: "The picture cannot be read right now. Please try again in a moment.",
  });

/**
 * Readings of a floor plan's picture (Phase 3 S12; ADR-0011, PRD 7.5). Before a plan's picture may be sent to AI,
 * what is personal on it is covered on our own server: the worker reads the text with Tesseract, plain rules say
 * what is a name, a phone number, an address or an identity number, and the covered copy is the only one that
 * can leave. A person sees what was found, can add and remove boxes, and must look first whenever the reading
 * was not sure of itself. A plan has one reading at a time: a new one takes the place of the old.
 */
@ApiTags("floor-plans")
@Controller()
export class PlanReadingsController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(STORAGE) private readonly storage: ObjectStore,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(ENV) private readonly env: Env,
    @Inject(AiJobs) private readonly ai: AiJobs,
  ) {}

  /** The unit the workspace writes lengths in: a bare number on a drawing is read in it unless the drawing says. */
  private async unit(tx: TenantTx): Promise<LengthUnit> {
    const tenant = await tx.tenants.findUnique({
      where: { id: requestContext.requireTenant().id },
      select: { length_unit: true },
    });
    return LENGTH_UNITS.find((unit) => unit === tenant?.length_unit) ?? "mm";
  }

  /**
   * Brings a reading up to date with the AI job it waits for: the rooms when the job was answered with what was
   * asked for, "by hand" with the reason when it was not answered. Nothing changes while the job is still open.
   */
  private async settle(tx: TenantTx, row: PlanReadingRow): Promise<PlanReadingRow> {
    if (row.status !== "reading" || !row.aiJobId) return row;
    const job = await findAiJob(tx, row.aiJobId);
    if (job && (job.status === "waiting" || job.status === "running")) return row;
    const rooms = job?.status === "done" ? parsePlanReading(job.result) : null;
    const reason = rooms ? null : job?.status === "done" ? "invalid_answer" : (job?.reason ?? "failed");
    const changed = await finishPlanRead(
      tx,
      rooms ? { id: row.id, rooms } : { id: row.id, reason: reason ?? "failed" },
    );
    if (changed)
      await tx.audit_events.create({
        data: {
          tenant_id: requestContext.requireTenant().id,
          actor_kind: "system",
          action: rooms ? "system.plan_reading.read" : "system.plan_reading.by_hand",
          entity_type: "plan_reading",
          entity_id: row.id,
          // How it ended and how many rooms, never the rooms themselves.
          after: rooms ? { rooms: rooms.rooms.length } : { reason },
        },
      });
    const [now] = await findPlanReadings(tx, { id: row.id });
    return now ?? row;
  }

  private viewer() {
    const ctx = requestContext.require();
    const has = (permission: string): boolean => ctx.permissions?.has(permission) ?? false;
    return {
      tenantId: requestContext.requireTenant().id,
      userId: ctx.principal?.userId ?? null,
      seesAllProjects: has("projects.read_all"),
      canWrite: has("plans.write"),
    };
  }

  /** The plan, if the caller can see its project; otherwise "not found", as for the plan itself. */
  private async plan(tx: TenantTx, id: string) {
    const v = this.viewer();
    const [row] = await findFloorPlans(tx, { id });
    if (!row) throw notFound("Floor plan");
    const [project] = await findProjects(tx, {
      id: row.projectId,
      ...(v.seesAllProjects || !v.userId ? {} : { memberUserId: v.userId }),
    });
    if (!project) throw notFound("Floor plan");
    return row;
  }

  /** A reading, if the caller can see the plan it belongs to. */
  private async reading(tx: TenantTx, id: string): Promise<PlanReadingRow> {
    const [row] = await findPlanReadings(tx, { id });
    if (!row?.floorPlanId) throw notFound();
    await this.plan(tx, row.floorPlanId).catch(() => {
      throw notFound();
    });
    return row;
  }

  private async wake(tenantId: string, readingId: string): Promise<void> {
    try {
      await this.queue.enqueue("plan-redact", { tenantId, readingId });
    } catch {
      throw new ServiceUnavailableException({
        code: "queue_unavailable",
        message: "The picture cannot be worked on right now. Please try again in a moment.",
      });
    }
  }

  /** The plan's reading as it stands, or `null` when its picture was never read. */
  @RequirePermissions("plans.read")
  @Get("floor-plans/:id/reading")
  @ApiZodResponse(200, z.object({ enabled: z.boolean(), reading: planReadingView.nullable() }))
  async current(
    @Param("id", idParam) id: string,
  ): Promise<{ enabled: boolean; reading: PlanReadingView | null }> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.plan(tx, id);
      const [found] = await findPlanReadings(tx, { floorPlanId: id });
      const row = found ? await this.settle(tx, found) : null;
      return {
        enabled: this.env.OCR_PROVIDER !== "off",
        reading: row ? toPlanReadingView(row, v.canWrite, await this.unit(tx)) : null,
      };
    });
  }

  /**
   * Starts a reading of the plan's picture: the worker finds what is personal on the part the person kept and
   * covers it. Nothing is sent anywhere by this. An earlier reading of the plan, and its copies, go.
   */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "plan_reading" })
  @Post("floor-plans/:id/readings")
  @HttpCode(202)
  @ApiZodBody(startPlanReadingSchema)
  @ApiZodResponse(202, planReadingView, "Accepted")
  async start(
    @Param("id", idParam) id: string,
    @ZodBody(startPlanReadingSchema) body: StartPlanReadingInput,
  ): Promise<PlanReadingView> {
    const v = this.viewer();
    if (this.env.OCR_PROVIDER === "off")
      throw new ConflictException({
        code: "covering_off",
        message: "Covering personal text is switched off on this server",
      });
    const { made, stale } = await this.tdb.run(async (tx) => {
      await this.plan(tx, id);
      const [picture] = await findAttachments(tx, { kind: "floor_plan_source", entityId: id });
      if (!picture) throw new ConflictException({ code: "no_picture", message: "The plan has no picture" });
      if (picture.contentType !== "image/jpeg" && picture.contentType !== "image/png")
        throw new ConflictException({ code: "no_picture", message: "The plan's picture is not an image" });
      const stale = await deletePlanReadings(tx, { floorPlanId: id });
      const made = await createPlanReading(tx, {
        tenantId: v.tenantId,
        userId: v.userId,
        floorPlanId: id,
        audience: "staff",
        sourceKey: picture.objectKey,
        sourceType: picture.contentType,
        sourceSha256: picture.sha256,
        crop: body.crop,
      });
      // Inside the transaction: a queue that cannot take the job leaves no reading behind.
      await this.wake(v.tenantId, made.id);
      return { made, stale };
    });
    for (const key of stale) await this.storage.delete(key).catch(() => undefined);
    return toPlanReadingView(made, v.canWrite);
  }

  /**
   * A person's say on what is covered: the whole list of boxes as it should be, in the pixels of the picture as
   * it was worked on. The covered copy is made again from exactly these. Not once it is on its way to AI.
   */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "plan_reading" })
  @Put("plan-readings/:id/cover")
  @ApiZodBody(coverPlanReadingSchema)
  @ApiZodResponse(200, planReadingView)
  async cover(
    @Param("id", idParam) id: string,
    @ZodBody(coverPlanReadingSchema) body: CoverPlanReadingInput,
  ): Promise<PlanReadingView> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      await this.reading(tx, id);
      const row = await coverPlanReading(tx, { id, boxes: body.boxes, userId: v.userId });
      if (!row)
        throw new ConflictException({
          code: "reading_wrong_state",
          message: "What is covered cannot be changed now",
        });
      await this.wake(v.tenantId, id);
      return toPlanReadingView(row, v.canWrite);
    });
  }

  /**
   * Asks AI to read the rooms from the covered copy (Phase 3 S13). Only a reading that is ready has one; the
   * picture as received is never sent. The answer is a job: answered at once from an earlier answer to the same
   * covered picture, waiting for the worker, or ended "by hand" with the reason (AI not on, the notice not
   * accepted, the month's allowance used up). What comes back is a room list for a person to check.
   */
  @RequirePermissions("plans.write", "ai.use")
  @AuditEntity({ type: "plan_reading" })
  @Post("plan-readings/:id/read")
  @HttpCode(202)
  @ApiZodResponse(202, planReadingView, "Accepted")
  async read(
    @Param("id", idParam) id: string,
    @Headers("x-actor-country") country?: string,
  ): Promise<PlanReadingView> {
    const v = this.viewer();
    const { row, unit } = await this.tdb.run(async (tx) => ({
      row: await this.reading(tx, id),
      unit: await this.unit(tx),
    }));
    if (row.status !== "ready" || !row.coveredSha256)
      throw new ConflictException({
        code: "reading_wrong_state",
        message: "There is no covered copy to read yet",
      });
    const hint = `Where a size has no unit mark, this firm's drawings are usually in ${UNIT_WORDS[unit]}.`;
    const job = await this.ai.ask({
      task: "floorplan.read",
      audience: row.audience,
      promptVersion: PLAN_READ_PROMPT,
      input: { readingId: id, hint },
      // The same covered picture read again is the same question, whichever reading it belongs to.
      sameAs: { picture: row.coveredSha256, hint },
      subject: { kind: "plan_reading", id },
      actorCountry: countryOf(country),
    });
    return this.tdb.run(async (tx) => {
      if (!(await startPlanRead(tx, { id, aiJobId: job.id })))
        throw new ConflictException({
          code: "reading_wrong_state",
          message: "There is no covered copy to read yet",
        });
      const [asked] = await findPlanReadings(tx, { id });
      // Answered already (from an earlier answer), or ended at once: the reading says so straight away.
      const now = asked ? await this.settle(tx, asked) : row;
      return toPlanReadingView(now, v.canWrite, unit);
    });
  }

  private async copy(id: string, which: "prepared" | "covered", res: Response): Promise<StreamableFile> {
    const key = await this.tdb.run(async (tx) => {
      const row = await this.reading(tx, id);
      return which === "prepared" ? row.preparedKey : row.coveredKey;
    });
    if (!key) throw notFound("Picture");
    const file = await this.storage.get(key).catch(() => {
      throw storeDown();
    });
    if (!file) throw notFound("Picture");
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }

  /** The picture as it was worked on (turned, cropped, sized), for the person who checks the boxes. */
  @RequirePermissions("plans.read")
  @Get("plan-readings/:id/picture")
  @ApiProduces("image/png")
  @ApiResponse({ status: 200, description: "The picture as it was worked on" })
  picture(
    @Param("id", idParam) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return this.copy(id, "prepared", res);
  }

  /** The covered copy: exactly what would be sent, and nothing else ever is. */
  @RequirePermissions("plans.read")
  @Get("plan-readings/:id/covered")
  @ApiProduces("image/png")
  @ApiResponse({ status: 200, description: "The covered copy" })
  covered(
    @Param("id", idParam) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return this.copy(id, "covered", res);
  }

  /** Removes a reading with both its copies. The plan and its picture stay. */
  @RequirePermissions("plans.write")
  @AuditEntity({ type: "plan_reading" })
  @Delete("plan-readings/:id")
  @HttpCode(204)
  @ApiResponse({ status: 204, description: "Removed" })
  async remove(@Param("id", idParam) id: string): Promise<void> {
    const stale = await this.tdb.run(async (tx) => {
      await this.reading(tx, id);
      return deletePlanReadings(tx, { id });
    });
    for (const key of stale) await this.storage.delete(key).catch(() => undefined);
  }
}
