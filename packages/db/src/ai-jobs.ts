import {
  AI_JOB_ATTEMPTS,
  AI_JOB_LOST_MINUTES,
  type AiCall,
  type AiJobStatus,
  type AiOutcome,
  type AiPolicy,
  type AiTask,
  type Audience,
} from "@designos/config";
import { assertUuid, type TenantTx } from "./client.js";

/**
 * AI jobs (Phase 3 S11; PRD 7.4 to 7.7). A row is a question for the Python AI worker and what became of it. The
 * rows are the queue: the worker asks for the next one, and the one it gets belongs to the workspace that has
 * waited longest, so that one workspace with many jobs cannot keep the others waiting. Row-level security scopes
 * every query to the tenant, except the two the worker's hand-out needs, which run under the platform role.
 */
export interface AiJobRow {
  id: string;
  task: AiTask;
  audience: Audience;
  promptVersion: string;
  status: AiJobStatus;
  outcome: AiOutcome | null;
  result: unknown;
  finalPath: string | null;
  reason: string | null;
  provider: string | null;
  model: string | null;
  subjectKind: string | null;
  subjectId: string | null;
  createdBy: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

interface Raw {
  id: string;
  task: AiTask;
  audience: Audience;
  prompt_version: string;
  status: AiJobStatus;
  outcome: AiOutcome | null;
  result: unknown;
  final_path: string | null;
  reason: string | null;
  provider: string | null;
  model: string | null;
  subject_kind: string | null;
  subject_id: string | null;
  created_by: string | null;
  created_at: Date;
  finished_at: Date | null;
}
const toRow = (r: Raw): AiJobRow => ({
  id: r.id,
  task: r.task,
  audience: r.audience,
  promptVersion: r.prompt_version,
  status: r.status,
  outcome: r.outcome,
  result: r.result ?? null,
  finalPath: r.final_path,
  reason: r.reason,
  provider: r.provider,
  model: r.model,
  subjectKind: r.subject_kind,
  subjectId: r.subject_id,
  createdBy: r.created_by,
  createdAt: r.created_at,
  finishedAt: r.finished_at,
});

export interface NewAiJob {
  tenantId: string;
  userId: string | null;
  task: AiTask;
  audience: Audience;
  actorCountry: string | null;
  consented: boolean;
  promptVersion: string;
  input: unknown;
  inputHash: string;
  subject?: { kind: string; id: string } | undefined;
}

async function insert(
  tx: TenantTx,
  o: NewAiJob,
  end:
    | { status: "waiting" }
    | { status: "final"; finalPath: string; reason: string }
    | { status: "done"; from: AiJobRow },
): Promise<AiJobRow> {
  assertUuid(o.tenantId);
  if (o.userId) assertUuid(o.userId, "user id");
  if (o.subject) assertUuid(o.subject.id, "subject id");
  const from = end.status === "done" ? end.from : null;
  const final = end.status === "final" ? end : null;
  const rows = await tx.$queryRaw<Raw[]>`
    INSERT INTO app.ai_jobs (tenant_id, task, audience, actor_country, consented, prompt_version, input, input_hash,
                             subject_kind, subject_id, status, outcome, result, final_path, reason, provider, model,
                             cached_from, finished_at, created_by)
    VALUES (${o.tenantId}::uuid, ${o.task}, ${o.audience}, ${o.actorCountry}, ${o.consented}, ${o.promptVersion},
            ${JSON.stringify(o.input)}::jsonb, ${o.inputHash}, ${o.subject?.kind ?? null},
            ${o.subject?.id ?? null}::uuid, ${end.status}, ${from ? "cached" : null},
            ${from ? JSON.stringify(from.result) : null}::jsonb, ${final?.finalPath ?? null},
            ${final?.reason ?? null}, ${from?.provider ?? null}, ${from?.model ?? null}, ${from?.id ?? null}::uuid,
            ${end.status === "waiting" ? null : new Date()}::timestamptz, ${o.userId}::uuid)
    RETURNING id, task, audience, prompt_version, status, outcome, result, final_path, reason, provider, model,
              subject_kind, subject_id, created_by, created_at, finished_at`;
  const row = rows[0];
  if (!row) throw new Error("The AI job was not recorded");
  return toRow(row);
}

/** Records a job that waits for the worker. */
export const createAiJob = (tx: TenantTx, o: NewAiJob): Promise<AiJobRow> =>
  insert(tx, o, { status: "waiting" });

/** Records a job that nobody will be asked about, with what the person is offered instead and why. */
export const refuseAiJob = (
  tx: TenantTx,
  o: NewAiJob & { finalPath: string; reason: string },
): Promise<AiJobRow> => insert(tx, o, { status: "final", finalPath: o.finalPath, reason: o.reason });

/** Records a job that an earlier one has answered already: the same answer, and no call. */
export const answerAiJobFrom = (tx: TenantTx, o: NewAiJob, from: AiJobRow): Promise<AiJobRow> =>
  insert(tx, o, { status: "done", from });

/**
 * The newest answer this workspace was given to the same question (the hash covers the task, the prompt and what
 * it was filled with). An answer that itself came from an earlier one is passed over, so that the source stays
 * the job a model answered.
 */
export async function findSameAiAnswer(
  tx: TenantTx,
  o: { task: AiTask; inputHash: string },
): Promise<AiJobRow | null> {
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT id, task, audience, prompt_version, status, outcome, result, final_path, reason, provider, model,
           subject_kind, subject_id, created_by, created_at, finished_at
      FROM app.ai_jobs
     WHERE task = ${o.task} AND input_hash = ${o.inputHash} AND status = 'done' AND outcome <> 'cached'
     ORDER BY created_at DESC, id
     LIMIT 1`;
  return rows[0] ? toRow(rows[0]) : null;
}

export async function findAiJob(tx: TenantTx, id: string): Promise<AiJobRow | null> {
  assertUuid(id, "job id");
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT id, task, audience, prompt_version, status, outcome, result, final_path, reason, provider, model,
           subject_kind, subject_id, created_by, created_at, finished_at
      FROM app.ai_jobs
     WHERE id = ${id}::uuid`;
  return rows[0] ? toRow(rows[0]) : null;
}

/** The workspace's latest jobs, newest first. */
export async function findRecentAiJobs(tx: TenantTx, limit = 50): Promise<AiJobRow[]> {
  const rows = await tx.$queryRaw<Raw[]>`
    SELECT id, task, audience, prompt_version, status, outcome, result, final_path, reason, provider, model,
           subject_kind, subject_id, created_by, created_at, finished_at
      FROM app.ai_jobs
     ORDER BY created_at DESC, id
     LIMIT ${Math.min(Math.max(Math.trunc(limit), 1), 200)}::int`;
  return rows.map(toRow);
}

/** What the worker is handed: the job, and what its router decides on, as the workspace stands right now. */
export interface ClaimedAiJob {
  id: string;
  tenantId: string;
  task: AiTask;
  audience: Audience;
  promptVersion: string;
  input: unknown;
  attempt: number;
  context: {
    aiEnabled: boolean;
    aiPolicy: string;
    tenantRegion: string;
    actorCountry: string | null;
    consented: boolean;
  };
}

/**
 * Hands the next waiting job to the worker. Runs under the platform role, because it looks across workspaces:
 * the job taken is the oldest one of the workspace that was served least recently (never served comes first).
 * Jobs a worker took and never came back about are put back first, or given up after a few times. The
 * workspace's switch, policy and region are read now, so that switching AI off also stops what was waiting.
 */
export async function claimNextAiJob(tx: TenantTx): Promise<ClaimedAiJob | null> {
  await tx.$executeRaw`
    UPDATE app.ai_jobs
       SET status = CASE WHEN attempts >= ${AI_JOB_ATTEMPTS} THEN 'failed' ELSE 'waiting' END,
           error = CASE WHEN attempts >= ${AI_JOB_ATTEMPTS} THEN 'worker_lost' ELSE error END,
           finished_at = CASE WHEN attempts >= ${AI_JOB_ATTEMPTS} THEN now() END
     WHERE status = 'running' AND started_at < now() - make_interval(mins => ${AI_JOB_LOST_MINUTES}::int)`;
  const rows = await tx.$queryRaw<
    {
      id: string;
      tenant_id: string;
      task: AiTask;
      audience: Audience;
      prompt_version: string;
      input: unknown;
      attempts: number;
      actor_country: string | null;
      consented: boolean;
    }[]
  >`
    UPDATE app.ai_jobs j
       SET status = 'running', started_at = now(), attempts = j.attempts + 1
     WHERE j.id = (
       SELECT w.id
         FROM app.ai_jobs w
        WHERE w.status = 'waiting'
        ORDER BY (SELECT max(r.started_at) FROM app.ai_jobs r WHERE r.tenant_id = w.tenant_id) ASC NULLS FIRST,
                 w.created_at, w.id
        LIMIT 1
          FOR UPDATE OF w SKIP LOCKED)
    RETURNING j.id, j.tenant_id, j.task, j.audience, j.prompt_version, j.input, j.attempts, j.actor_country,
              j.consented`;
  const job = rows[0];
  if (!job) return null;
  const tenants = await tx.$queryRaw<{ ai_enabled: boolean; ai_policy: string; region: string }[]>`
    SELECT ai_enabled, ai_policy, region FROM platform.tenants WHERE id = ${job.tenant_id}::uuid`;
  const tenant = tenants[0];
  if (!tenant) throw new Error("claimNextAiJob: the job's workspace is gone");
  return {
    id: job.id,
    tenantId: job.tenant_id,
    task: job.task,
    audience: job.audience,
    promptVersion: job.prompt_version,
    input: job.input,
    attempt: job.attempts,
    context: {
      aiEnabled: tenant.ai_enabled,
      aiPolicy: tenant.ai_policy,
      tenantRegion: tenant.region.trim(),
      actorCountry: job.actor_country,
      consented: job.consented,
    },
  };
}

/**
 * Says what became of a job the worker had taken, and keeps a row for every call it made. Null when the job is
 * not running any more (told twice, or given up meanwhile): then nothing is written, the calls included.
 */
export async function finishAiJob(
  tx: TenantTx,
  o: {
    tenantId: string;
    id: string;
    calls: readonly AiCall[];
    regionExcluded: boolean;
  } & (
    | { outcome: "ok" | "fallback" | "repaired"; result: unknown; provider: string; model: string }
    | { outcome: "final"; finalPath: string; reason: string | null }
  ),
): Promise<AiJobRow | null> {
  assertUuid(o.tenantId);
  assertUuid(o.id, "job id");
  const answered = o.outcome !== "final";
  const rows = await tx.$queryRaw<Raw[]>`
    UPDATE app.ai_jobs
       SET status = ${answered ? "done" : "final"}, outcome = ${answered ? o.outcome : null},
           result = ${answered ? JSON.stringify(o.result) : null}::jsonb,
           final_path = ${answered ? null : o.finalPath}, reason = ${answered ? null : o.reason},
           provider = ${answered ? o.provider : null}, model = ${answered ? o.model : null},
           region_excluded = ${o.regionExcluded}, error = NULL, finished_at = now()
     WHERE id = ${o.id}::uuid AND status = 'running'
    RETURNING id, task, audience, prompt_version, status, outcome, result, final_path, reason, provider, model,
              subject_kind, subject_id, created_by, created_at, finished_at`;
  const row = rows[0];
  if (!row) return null;
  for (const call of o.calls)
    await tx.$executeRaw`
      INSERT INTO app.ai_usage (tenant_id, job_id, task, provider, model, prompt_version, outcome, input_tokens,
                                output_tokens, latency_ms)
      VALUES (${o.tenantId}::uuid, ${o.id}::uuid, ${row.task}, ${call.provider}, ${call.model},
              ${row.prompt_version}, ${call.outcome}, ${call.inputTokens}::int, ${call.outputTokens}::int,
              ${call.latencyMs}::int)`;
  return toRow(row);
}

/**
 * Takes back a job that broke in the worker's hands: it waits again, or is given up after a few times. Says which
 * of the two happened, or null when the job was not running.
 */
export async function releaseAiJob(
  tx: TenantTx,
  o: { id: string; error: string },
): Promise<"waiting" | "failed" | null> {
  assertUuid(o.id, "job id");
  const rows = await tx.$queryRaw<{ status: "waiting" | "failed" }[]>`
    UPDATE app.ai_jobs
       SET status = CASE WHEN attempts >= ${AI_JOB_ATTEMPTS} THEN 'failed' ELSE 'waiting' END,
           error = ${o.error.slice(0, 500)},
           finished_at = CASE WHEN attempts >= ${AI_JOB_ATTEMPTS} THEN now() END
     WHERE id = ${o.id}::uuid AND status = 'running'
    RETURNING status`;
  return rows[0]?.status ?? null;
}

/** How a workspace's jobs ended and what its calls used, between two instants. */
export interface AiUsageSummary {
  jobs: {
    task: AiTask;
    status: AiJobStatus;
    outcome: AiOutcome | null;
    reason: string | null;
    jobs: number;
  }[];
  calls: {
    task: AiTask;
    provider: string;
    model: string;
    outcome: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  }[];
}

export async function summariseAiUsage(tx: TenantTx, o: { from: Date; to: Date }): Promise<AiUsageSummary> {
  const jobs = await tx.$queryRaw<
    { task: AiTask; status: AiJobStatus; outcome: AiOutcome | null; reason: string | null; jobs: bigint }[]
  >`
    SELECT task, status, outcome, reason, count(*) AS jobs
      FROM app.ai_jobs
     WHERE created_at >= ${o.from} AND created_at < ${o.to}
     GROUP BY task, status, outcome, reason
     ORDER BY task COLLATE "C", status COLLATE "C", outcome COLLATE "C" NULLS FIRST, reason COLLATE "C" NULLS FIRST`;
  const calls = await tx.$queryRaw<
    {
      task: AiTask;
      provider: string;
      model: string;
      outcome: string;
      calls: bigint;
      input_tokens: bigint;
      output_tokens: bigint;
      latency_ms: bigint;
    }[]
  >`
    SELECT task, provider, model, outcome, count(*) AS calls, sum(input_tokens) AS input_tokens,
           sum(output_tokens) AS output_tokens, sum(latency_ms) AS latency_ms
      FROM app.ai_usage
     WHERE created_at >= ${o.from} AND created_at < ${o.to}
     GROUP BY task, provider, model, outcome
     ORDER BY task COLLATE "C", provider COLLATE "C", model COLLATE "C", outcome COLLATE "C"`;
  return {
    jobs: jobs.map((r) => ({ ...r, jobs: Number(r.jobs) })),
    calls: calls.map((r) => ({
      task: r.task,
      provider: r.provider,
      model: r.model,
      outcome: r.outcome,
      calls: Number(r.calls),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      latencyMs: Number(r.latency_ms),
    })),
  };
}

/**
 * Sets the workspace's own AI policy, inside the request's transaction (through a database function, because the
 * app role cannot write the workspace's row). Gives back the policy as it now stands.
 */
export async function setTenantAiPolicy(tx: TenantTx, policy: AiPolicy): Promise<AiPolicy> {
  const rows = await tx.$queryRaw<{ policy: AiPolicy | null }[]>`
    SELECT platform.set_tenant_ai_policy(${policy}) AS policy`;
  const now = rows[0]?.policy;
  if (!now) throw new Error("setTenantAiPolicy: no workspace in this transaction");
  return now;
}
