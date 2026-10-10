import { Controller, Get, Inject, NotFoundException, Param, Put, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  AI_JOB_STATUSES,
  AI_OUTCOMES,
  AI_POLICIES,
  AI_TASKS,
  CONSENT_TEXT_VERSIONS,
  setAiPolicySchema,
  type Env,
  type SetAiPolicyInput,
} from "@designos/config";
import { findAiJob, findRecentAiJobs, setTenantAiPolicy, summariseAiUsage } from "@designos/db";
import { z } from "zod";
import { RequirePermissions, TenantMember } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { ENV } from "../tokens.js";
import { aiConsentOf, AiJobs, aiJobView, toAiJobView, type AiJobView } from "./ai-jobs.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const statusView = z.object({
  /** Whether a question would reach a model at all: a worker can be let in, AI is on for the workspace, and its
   * policy is not "off". */
  available: z.boolean(),
  /** The pilot's switch, which only the platform's owner turns. */
  enabled: z.boolean(),
  policy: z.enum(AI_POLICIES),
  /** Whether a worker can be let in on this server at all. */
  workerSet: z.boolean(),
  /** This person's answer to the disclosure of what the free tiers do with content. */
  consent: z.enum(["granted", "declined", "none"]),
  consentTextVersion: z.string(),
  canUse: z.boolean(),
  canManage: z.boolean(),
});

const usageQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) });
const usageView = z.object({
  days: z.number().int(),
  jobs: z.array(
    z.object({
      task: z.enum(AI_TASKS),
      status: z.enum(AI_JOB_STATUSES),
      outcome: z.enum(AI_OUTCOMES).nullable(),
      reason: z.string().nullable(),
      jobs: z.number().int(),
    }),
  ),
  calls: z.array(
    z.object({
      task: z.enum(AI_TASKS),
      provider: z.string(),
      model: z.string(),
      outcome: z.string(),
      calls: z.number().int(),
      inputTokens: z.number().int(),
      outputTokens: z.number().int(),
      latencyMs: z.number().int(),
    }),
  ),
  recent: z.array(aiJobView.omit({ result: true })),
});

/** What a workspace sees of AI: whether it is on, a job's state, and what was used (PRD 7.6, M18). */
@ApiTags("ai")
@Controller("ai")
export class AiController {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(AiJobs) private readonly jobs: AiJobs,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @TenantMember()
  @Get("status")
  @ApiZodResponse(200, statusView)
  async status(): Promise<z.infer<typeof statusView>> {
    const ctx = requestContext.require();
    const tenantId = requestContext.requireTenant().id;
    const userId = ctx.principal?.userId ?? "";
    return this.tdb.run(async (tx) => {
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { ai_enabled: true, ai_policy: true },
      });
      const policy =
        tenant?.ai_policy === "on" || tenant?.ai_policy === "groq_only" ? tenant.ai_policy : "off";
      const enabled = tenant?.ai_enabled ?? false;
      return {
        available: enabled && policy !== "off" && Boolean(this.env.AI_WORKER_TOKEN),
        enabled,
        policy,
        workerSet: Boolean(this.env.AI_WORKER_TOKEN),
        consent: await aiConsentOf(tx, userId),
        consentTextVersion: CONSENT_TEXT_VERSIONS.ai_free_tier_data_use,
        canUse: ctx.permissions?.has("ai.use") ?? false,
        canManage: ctx.permissions?.has("ai.settings.manage") ?? false,
      };
    });
  }

  /**
   * The workspace's own choice: every approved provider, Groq only, or no AI. Jobs that are waiting are decided by
   * the policy as it stands when they are handed out, so "off" also stops what was asked for a moment ago.
   */
  @RequirePermissions("ai.settings.manage")
  @AuditEntity({ type: "ai_policy", captureResult: true })
  @Put("policy")
  @ApiZodBody(setAiPolicySchema)
  @ApiZodResponse(200, setAiPolicySchema)
  async setPolicy(@ZodBody(setAiPolicySchema) body: SetAiPolicyInput): Promise<SetAiPolicyInput> {
    return { policy: await this.tdb.run((tx) => setTenantAiPolicy(tx, body.policy)) };
  }

  /** A job's state, for the person who asked (or whoever looks after AI in the workspace). */
  @RequirePermissions("ai.use")
  @Get("jobs/:id")
  @ApiZodResponse(200, aiJobView)
  async job(@Param("id", idParam) id: string): Promise<AiJobView> {
    const ctx = requestContext.require();
    const row = await this.tdb.run((tx) => findAiJob(tx, id));
    const own = row?.createdBy !== null && row?.createdBy === ctx.principal?.userId;
    if (!row || !(own || ctx.permissions?.has("ai.settings.manage")))
      throw new NotFoundException({ code: "not_found", message: "AI job not found" });
    return toAiJobView(row, this.jobs.finalPath(row.task));
  }

  @RequirePermissions("ai.settings.manage")
  @Get("usage")
  @ApiZodResponse(200, usageView)
  async usage(
    @Query(new ZodValidationPipe(usageQuery)) q: z.infer<typeof usageQuery>,
  ): Promise<z.infer<typeof usageView>> {
    const to = new Date();
    const from = new Date(to.getTime() - q.days * 86_400_000);
    return this.tdb.run(async (tx) => {
      const summary = await summariseAiUsage(tx, { from, to });
      const recent = await findRecentAiJobs(tx, 25);
      return {
        days: q.days,
        ...summary,
        recent: recent.map((row) => ({
          ...toAiJobView(row, this.jobs.finalPath(row.task)),
          // What happened, not what was answered: the answer stays with the job.
          result: undefined,
        })),
      };
    });
  }
}
