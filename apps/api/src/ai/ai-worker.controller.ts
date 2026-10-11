import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
  StreamableFile,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  AI_AUDIENCES,
  AI_TASKS,
  approvedModelRefs,
  finishAiJobSchema,
  releaseAiJobSchema,
  takeAiPoolSchema,
  type Allowlist,
  type Env,
  type FinishAiJobInput,
  type ReleaseAiJobInput,
  type TakeAiPoolInput,
} from "@designos/config";
import {
  claimNextAiJob,
  consumePoolQuota,
  findPlanReadingForJob,
  finishAiJob,
  releaseAiJob,
  type Db,
} from "@designos/db";
import type { ObjectStore } from "@designos/integrations-storage";
import { createHash } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import { AiWorkerOnly } from "../auth/access.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { AI_ALLOWLIST, DB, ENV, STORAGE } from "../tokens.js";

const idParam = new ZodValidationPipe(z.uuid());

const claimView = z.object({
  job: z
    .object({
      id: z.uuid(),
      tenantId: z.uuid(),
      task: z.enum(AI_TASKS),
      audience: z.enum(AI_AUDIENCES),
      promptVersion: z.string(),
      input: z.unknown(),
      attempt: z.number().int(),
      /** What the worker's router decides on, as the workspace stands when the job is handed out. */
      context: z.object({
        aiEnabled: z.boolean(),
        aiPolicy: z.string(),
        tenantRegion: z.string(),
        actorCountry: z.string().nullable(),
        consented: z.boolean(),
      }),
    })
    .nullable(),
});

/**
 * The Python AI worker's side of the API (ADR-0012): it has no database of its own and writes everything through
 * here. It asks for the next job, and says what became of it. No person can call these addresses.
 */
@ApiTags("ai-worker")
@AiWorkerOnly()
@Controller("internal/ai")
export class AiWorkerController {
  private readonly refs: ReadonlySet<string>;
  private readonly log = new Logger("AiPool");

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AI_ALLOWLIST) approved: Allowlist,
    @Inject(ENV) private readonly env: Env,
    @Inject(STORAGE) private readonly storage: ObjectStore,
  ) {
    this.refs = approvedModelRefs(approved);
  }

  /** The next waiting job, of the workspace that has waited longest; `job` is null when nothing waits. */
  @Post("claim")
  @HttpCode(200)
  @ApiZodResponse(200, claimView)
  async claim(): Promise<z.infer<typeof claimView>> {
    const requestId = requestContext.require().requestId;
    const job = await this.db.asPlatform("the AI worker takes the next job across workspaces", async (tx) => {
      const taken = await claimNextAiJob(tx);
      if (taken)
        await tx.audit_events.create({
          data: {
            tenant_id: taken.tenantId,
            actor_kind: "system",
            action: "system.ai.job_taken",
            entity_type: "ai_job",
            entity_id: taken.id,
            after: { attempt: taken.attempt },
            request_id: requestId,
          },
        });
      return taken;
    });
    return { job };
  }

  /**
   * The picture a job is about: the covered copy of a floor plan's picture, and never anything else (ADR-0011).
   * It is handed out only while the reading it belongs to is being read, and only if the stored bytes are the
   * ones that were recorded when it was covered. The picture as it was received has no address here at all.
   */
  @Get("jobs/:id/picture")
  async picture(
    @Param("id", idParam) id: string,
    @Query("tenantId", idParam) tenantId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const gone = (): NotFoundException => new NotFoundException({ code: "not_found", message: "No picture" });
    const reading = await this.db.withTenant(tenantId, (tx) => findPlanReadingForJob(tx, id));
    if (reading?.status !== "reading" || !reading.coveredKey || !reading.coveredSha256) throw gone();
    const file = await this.storage.get(reading.coveredKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The picture cannot be read right now",
      });
    });
    if (!file || createHash("sha256").update(file.body).digest("hex") !== reading.coveredSha256) throw gone();
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "no-store");
    return new StreamableFile(file.body);
  }

  /**
   * One call's worth of a provider's daily allowance, shared by every workspace (the platform has one account at
   * each provider). The worker asks before it calls; when the day's allowance is used up it does not call. The
   * counter belongs to no workspace, so it is kept with the platform role.
   */
  @Post("pool")
  @HttpCode(200)
  @ApiZodBody(takeAiPoolSchema)
  async pool(
    @ZodBody(takeAiPoolSchema) body: TakeAiPoolInput,
  ): Promise<{ allowed: boolean; used: number; cap: number }> {
    const cap = body.provider === "groq" ? this.env.AI_GROQ_DAILY_CALLS : this.env.AI_GOOGLE_DAILY_CALLS;
    const period = new Date().toISOString().slice(0, 10);
    const quota = await this.db.asPlatform(
      "the AI worker counts a call against the shared daily allowance",
      (tx) => consumePoolQuota(tx, { scope: "ai", key: body.provider, period, cap }),
    );
    if (quota.crossed80)
      this.log.warn(
        { provider: body.provider, used: quota.used, cap: quota.cap },
        "the AI allowance for the whole installation is at 80% for today",
      );
    return { allowed: quota.allowed, used: quota.used, cap: quota.cap };
  }

  /**
   * What became of a job. A report that names a model outside the approved file is refused whole: it would mean
   * the worker called something it must not, and that is not to be recorded as if it were in order.
   */
  @Post("jobs/:id/finish")
  @HttpCode(200)
  @ApiZodBody(finishAiJobSchema)
  async finish(
    @Param("id", idParam) id: string,
    @ZodBody(finishAiJobSchema) body: FinishAiJobInput,
  ): Promise<{ recorded: boolean }> {
    const named = [
      ...body.calls.map((call) => `${call.provider}:${call.model}`),
      ...(body.provider && body.model ? [`${body.provider}:${body.model}`] : []),
    ];
    const unapproved = named.filter((ref) => !this.refs.has(ref));
    if (unapproved.length > 0)
      throw new UnprocessableEntityException({
        code: "unapproved_model",
        message: "The report names a model that is not in the approved list",
        details: { unapproved: [...new Set(unapproved)] },
      });
    const requestId = requestContext.require().requestId;
    const row = await this.db.withTenant(body.tenantId, async (tx) => {
      const common = { tenantId: body.tenantId, id, calls: body.calls, regionExcluded: body.regionExcluded };
      const done =
        body.outcome === "final"
          ? await finishAiJob(tx, {
              ...common,
              outcome: "final",
              finalPath: body.finalPath ?? "manual",
              reason: body.reason ?? null,
            })
          : await finishAiJob(tx, {
              ...common,
              outcome: body.outcome,
              result: body.result,
              provider: body.provider ?? "",
              model: body.model ?? "",
            });
      if (done)
        await tx.audit_events.create({
          data: {
            tenant_id: body.tenantId,
            actor_kind: "system",
            action: "system.ai.job_finished",
            entity_type: "ai_job",
            entity_id: id,
            // Never the answer itself: what was asked and answered stays with the job.
            after: {
              status: done.status,
              outcome: done.outcome,
              finalPath: done.finalPath,
              reason: done.reason,
              provider: done.provider,
              model: done.model,
              calls: body.calls.length,
            },
            request_id: requestId,
          },
        });
      return done;
    });
    return { recorded: row !== null };
  }

  /** A job that broke in the worker's hands: it waits again, or is given up after a few times. */
  @Post("jobs/:id/release")
  @HttpCode(200)
  @ApiZodBody(releaseAiJobSchema)
  async release(
    @Param("id", idParam) id: string,
    @ZodBody(releaseAiJobSchema) body: ReleaseAiJobInput,
  ): Promise<{ status: "waiting" | "failed" | null }> {
    const requestId = requestContext.require().requestId;
    const status = await this.db.withTenant(body.tenantId, async (tx) => {
      const now = await releaseAiJob(tx, { id, error: body.error });
      if (now)
        await tx.audit_events.create({
          data: {
            tenant_id: body.tenantId,
            actor_kind: "system",
            action: "system.ai.job_released",
            entity_type: "ai_job",
            entity_id: id,
            after: { status: now },
            request_id: requestId,
          },
        });
      return now;
    });
    return { status };
  }
}
