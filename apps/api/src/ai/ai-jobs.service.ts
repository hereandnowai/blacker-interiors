import { Inject, Injectable, Logger } from "@nestjs/common";
import { promptProblem, readPrompt } from "@designos/ai";
import {
  AI_JOB_STATUSES,
  AI_OUTCOMES,
  AI_TASKS,
  CONSENT_TEXT_VERSIONS,
  isConsentCurrent,
  type AiRefusal,
  type AiTask,
  type Allowlist,
  type Audience,
  type Env,
} from "@designos/config";
import {
  answerAiJobFrom,
  consumeQuota,
  createAiJob,
  findSameAiAnswer,
  notifyQuotaWarning,
  refuseAiJob,
  type AiJobRow,
  type NewAiJob,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import type { JobQueue } from "../imports/job-queue.js";
import { hashStable } from "../quotes/quote-pdf.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { AI_ALLOWLIST, ENV, JOB_QUEUE } from "../tokens.js";

export const aiJobView = z.object({
  id: z.uuid(),
  task: z.enum(AI_TASKS),
  /** `waiting` and `running` are still open; `done` has an answer; `final` and `failed` offer `finalPath`. */
  status: z.enum(AI_JOB_STATUSES),
  outcome: z.enum(AI_OUTCOMES).nullable(),
  result: z.unknown().nullable(),
  /** What the person is offered when there is no answer: the task's manual path. */
  finalPath: z.string().nullable(),
  reason: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type AiJobView = z.infer<typeof aiJobView>;

/** What a question asked of AI needs besides its words. */
export interface AiQuestion {
  task: AiTask;
  audience: Audience;
  /** The prompt file and its version ("deck-wording.v1"); the worker loads it, the job keeps its name. */
  promptVersion: string;
  /** What the prompt is filled with. */
  input: Record<string, unknown>;
  /**
   * What makes two questions the same, when it is not the input itself: for a picture, the hash of its bytes, so
   * that the same file sent twice is read once.
   */
  sameAs?: unknown;
  /** What the job is about, for the screen that asked. */
  subject?: { kind: string; id: string };
  /** The country the edge reports for the person, if any. */
  actorCountry?: string | null;
  /** A visitor's or a client's own answer to the disclosure. A member of staff's is looked up. */
  consented?: boolean;
}

/** The country code the edge puts on a request, if it is one (not "XX" for unknown, not "T1" for Tor). */
export function countryOf(header: string | undefined): string | null {
  const code = header?.trim().toUpperCase() ?? "";
  return /^[A-Z]{2}$/.test(code) && code !== "XX" ? code : null;
}

/** A person's latest decision about the disclosure of what the free tiers do with content. */
export async function aiConsentOf(tx: TenantTx, userId: string): Promise<"granted" | "declined" | "none"> {
  const latest = await tx.consents.findFirst({
    where: { subject_kind: "user", subject_ref: userId, purpose: "ai_free_tier_data_use" },
    orderBy: [{ created_at: "desc" }, { id: "desc" }],
    select: { decision: true, text_version: true },
  });
  if (!latest) return "none";
  if (
    isConsentCurrent("ai_free_tier_data_use", { decision: latest.decision, textVersion: latest.text_version })
  )
    return "granted";
  // An acceptance of an older text counts for nothing: the person is asked again.
  return latest.text_version === CONSENT_TEXT_VERSIONS.ai_free_tier_data_use ? "declined" : "none";
}

/**
 * The one way a question reaches AI (PRD 7.4 to 7.6). The API never calls a model: it records the job and what the
 * worker's router decides on, and wakes the Python worker. A job is never an error to the person: when AI is not
 * on for the workspace, or the disclosure was not accepted, it ends at once on the task's final path; when the
 * same question was answered before, it is answered from that, without a call.
 */
@Injectable()
export class AiJobs {
  private readonly log = new Logger("AiJobs");

  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(AI_ALLOWLIST) private readonly approved: Allowlist,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** How many jobs of a task a workspace may have answered in a month. */
  monthlyCap(task: AiTask): number {
    return task === "floorplan.read"
      ? this.env.AI_FLOORPLAN_MONTHLY_CAP
      : task === "text.generate"
        ? this.env.AI_TEXT_MONTHLY_CAP
        : this.env.AI_MODERATION_MONTHLY_CAP;
  }

  /** What a task falls back to when nobody answers (manual, feature hidden, held for staff). */
  finalPath(task: AiTask): string {
    return this.approved.chains[task]?.final ?? "manual";
  }

  async ask(q: AiQuestion): Promise<AiJobRow> {
    // A job that could never be answered is a mistake in the code that asks, found here and not in the worker:
    // a prompt that does not exist or is for another task, or an input without something the prompt needs.
    const problem = promptProblem(readPrompt(q.promptVersion, this.env.AI_PROMPTS_DIR), q.task, q.input);
    if (problem) throw new Error(`This question cannot be asked of AI: ${problem}`);
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    const made = await this.tdb.run(async (tx) => {
      const tenant = await tx.tenants.findUnique({
        where: { id: tenantId },
        select: { ai_enabled: true, ai_policy: true },
      });
      const consented = q.consented ?? (userId ? (await aiConsentOf(tx, userId)) === "granted" : false);
      const job: NewAiJob = {
        tenantId,
        userId,
        task: q.task,
        audience: q.audience,
        actorCountry: q.actorCountry ?? null,
        consented,
        promptVersion: q.promptVersion,
        input: q.input,
        inputHash: hashStable({ task: q.task, prompt: q.promptVersion, content: q.sameAs ?? q.input }),
        subject: q.subject,
      };
      // Without a worker token no worker can be let in: a job would wait for ever.
      const refusal: AiRefusal | null = !this.env.AI_WORKER_TOKEN
        ? "ai_not_set_up"
        : !tenant?.ai_enabled
          ? "ai_not_enabled"
          : tenant.ai_policy === "off"
            ? "policy_off"
            : !consented
              ? "consent_declined"
              : null;
      if (refusal) return refuseAiJob(tx, { ...job, finalPath: this.finalPath(q.task), reason: refusal });
      const same = await findSameAiAnswer(tx, { task: q.task, inputHash: job.inputHash });
      if (same) return answerAiJobFrom(tx, job, same);
      // The workspace's allowance for the month, counted only for a question that would really be asked.
      const period = new Date().toISOString().slice(0, 7);
      const quota = await consumeQuota(tx, {
        tenantId,
        scope: "ai",
        key: q.task,
        period,
        cap: this.monthlyCap(q.task),
      });
      if (!quota.allowed)
        return refuseAiJob(tx, { ...job, finalPath: this.finalPath(q.task), reason: "allowance_used" });
      // Those who look after the workspace are told once at 80%, and once when the last one is used.
      const usedUp = quota.used === quota.cap;
      if (quota.crossed80 || usedUp) {
        await tx.audit_events.create({
          data: {
            tenant_id: tenantId,
            actor_kind: "system",
            action: usedUp ? "system.quota.used_up" : "system.quota.80_percent",
            entity_type: "quota",
            entity_id: `ai:${q.task}:${period}`,
            after: { used: quota.used, cap: quota.cap },
          },
        });
        await notifyQuotaWarning(tx, { scope: "ai", key: q.task, used: quota.used, cap: quota.cap });
      }
      return createAiJob(tx, job);
    });
    if (made.status === "waiting") {
      // The rows are the queue; this only wakes the worker. If the wake-up is lost, its regular look finds the job.
      try {
        await this.queue.enqueue("ai-job", { tenantId, jobId: made.id }, "ai");
      } catch (err) {
        this.log.warn(
          { err, jobId: made.id },
          "the AI worker could not be woken; the job waits for its next look",
        );
      }
    }
    return made;
  }
}

export const toAiJobView = (row: AiJobRow, finalPath: string): AiJobView => ({
  id: row.id,
  task: row.task,
  status: row.status,
  outcome: row.outcome,
  result: row.result ?? null,
  // A job that was given up has no path of its own; the person is offered the task's.
  finalPath: row.finalPath ?? (row.status === "failed" ? finalPath : null),
  reason: row.reason ?? (row.status === "failed" ? "failed" : null),
  provider: row.provider,
  model: row.model,
  createdAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});
