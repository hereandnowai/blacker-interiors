import { z } from "zod";

/**
 * AI jobs (Phase 3 S11; PRD 7.4 to 7.7): what the API records, and what the Python AI worker tells it back. No model
 * is named here: which models may be called is in `config/ai-models.allowlist.json` alone (Rule 3).
 */
export const AI_TASKS = ["floorplan.read", "text.generate", "moderation.check"] as const;
export type AiTask = (typeof AI_TASKS)[number];

export const AI_AUDIENCES = ["staff", "visitor", "client"] as const;
export const AI_PROVIDERS = ["groq", "google-ai-studio"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** waiting and running are open; done has an answer; final and failed offer the task's manual path. */
export const AI_JOB_STATUSES = ["waiting", "running", "done", "final", "failed"] as const;
export type AiJobStatus = (typeof AI_JOB_STATUSES)[number];

/** How an answer came about. `cached` is an earlier job's answer to the same question: no call was made. */
export const AI_OUTCOMES = ["ok", "fallback", "repaired", "cached"] as const;
export type AiOutcome = (typeof AI_OUTCOMES)[number];

/** Why a job ended without anyone being asked, as the API itself can tell before queueing. */
export const AI_REFUSALS = [
  "ai_not_set_up",
  "ai_not_enabled",
  "policy_off",
  "consent_declined",
  "allowance_used",
] as const;
export type AiRefusal = (typeof AI_REFUSALS)[number];

/** How often a job is handed to a worker before it is given up, and after how long a silent worker has lost it. */
export const AI_JOB_ATTEMPTS = 3;
export const AI_JOB_LOST_MINUTES = 15;

export const PROMPT_VERSION = /^[a-z0-9-]+\.v[0-9]+$/;

/** One call to a provider, as the worker's metering saw it. */
export const aiCallSchema = z
  .object({
    provider: z.enum(AI_PROVIDERS),
    model: z.string().min(1).max(80),
    /** "ok", or the kind of failure ("rate_limited", "timeout", "invalid_output" and so on). */
    outcome: z
      .string()
      .min(1)
      .max(40)
      .regex(/^[a-z0-9_]+$/),
    inputTokens: z.number().int().min(0).max(100_000_000).default(0),
    outputTokens: z.number().int().min(0).max(100_000_000).default(0),
    latencyMs: z.number().int().min(0).max(3_600_000).default(0),
  })
  .strict();
export type AiCall = z.infer<typeof aiCallSchema>;

const reason = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9_]+$/);

/** What the worker says became of a job it had taken. */
export const finishAiJobSchema = z
  .object({
    tenantId: z.uuid(),
    /** The router's word: answered at once, by a later model, after a repair pass, or by nobody. */
    outcome: z.enum(["ok", "fallback", "repaired", "final"]),
    result: z.unknown().optional(),
    provider: z.enum(AI_PROVIDERS).optional(),
    model: z.string().min(1).max(80).optional(),
    finalPath: reason.optional(),
    reason: reason.optional(),
    regionExcluded: z.boolean().default(false),
    calls: z.array(aiCallSchema).max(20).default([]),
  })
  .strict()
  .superRefine((o, ctx) => {
    if (o.outcome === "final") {
      if (!o.finalPath) ctx.addIssue({ code: "custom", path: ["finalPath"], message: "required" });
      return;
    }
    if (o.result === undefined || o.result === null)
      ctx.addIssue({ code: "custom", path: ["result"], message: "required" });
    if (!o.provider) ctx.addIssue({ code: "custom", path: ["provider"], message: "required" });
    if (!o.model) ctx.addIssue({ code: "custom", path: ["model"], message: "required" });
  });
export type FinishAiJobInput = z.infer<typeof finishAiJobSchema>;

/** What the worker says when a job broke in its hands: it is handed out again, a few times. */
export const releaseAiJobSchema = z
  .object({ tenantId: z.uuid(), error: z.string().min(1).max(500) })
  .strict();
export type ReleaseAiJobInput = z.infer<typeof releaseAiJobSchema>;

/** The worker asks for one call's worth of a provider's shared daily allowance before it calls. */
export const takeAiPoolSchema = z.object({ provider: z.enum(AI_PROVIDERS) }).strict();
export type TakeAiPoolInput = z.infer<typeof takeAiPoolSchema>;

/** What a workspace may choose: every approved provider, Groq only, or no AI at all. */
export const AI_POLICIES = ["on", "groq_only", "off"] as const;
export type AiPolicy = (typeof AI_POLICIES)[number];
export const setAiPolicySchema = z.object({ policy: z.enum(AI_POLICIES) }).strict();
export type SetAiPolicyInput = z.infer<typeof setAiPolicySchema>;
