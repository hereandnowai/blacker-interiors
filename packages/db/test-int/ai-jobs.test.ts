import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  answerAiJobFrom,
  claimNextAiJob,
  createAiJob,
  findAiJob,
  findRecentAiJobs,
  findSameAiAnswer,
  finishAiJob,
  refuseAiJob,
  releaseAiJob,
  summariseAiUsage,
  type NewAiJob,
} from "../src/ai-jobs.js";
import { createDb } from "../src/client.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const A = randomUUID();
const B = randomUUID();
const hash = (letter: string) => letter.repeat(64);
const job = (tenantId: string, over: Partial<NewAiJob> = {}): NewAiJob => ({
  tenantId,
  userId: null,
  task: "text.generate",
  audience: "staff",
  actorCountry: null,
  consented: true,
  promptVersion: "deck-wording.v1",
  input: { room: "Living" },
  inputHash: hash("1"),
  ...over,
});
const add = (tenantId: string, over: Partial<NewAiJob> = {}) =>
  db.withTenant(tenantId, (tx) => createAiJob(tx, job(tenantId, over)));
const claim = () => db.asPlatform("ai worker takes the next job (test)", (tx) => claimNextAiJob(tx));
/** Takes whatever earlier tests left waiting, so that the order of what follows is this test's own. */
async function drain(): Promise<void> {
  while (await claim()) {
    /* taken */
  }
}

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug, region] of [
    [A, `ai-a-${tag}`, "IN"],
    [B, `ai-b-${tag}`, "AE"],
  ] as const) {
    await pool.query(
      `INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone,
                                    ai_enabled,ai_policy)
       VALUES ($1,$2,$2,$3,'INR','en','mm','sqm','Asia/Kolkata',true,'groq_only')`,
      [id, slug, region],
    );
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("AI jobs", () => {
  it("hands the next job to the workspace that has waited longest, with what the router decides on", async () => {
    await drain();
    const a1 = await add(A, { actorCountry: "DE" });
    const a2 = await add(A, { inputHash: hash("2") });
    const a3 = await add(A, { inputHash: hash("3") });
    const b1 = await add(B, { audience: "visitor", consented: false });
    expect(a1).toMatchObject({ status: "waiting", outcome: null, result: null, provider: null });

    // Neither workspace was served yet: the oldest job goes first. Then the other workspace, although three
    // of the first one's jobs are older than its only one.
    const first = await claim();
    expect(first).toEqual({
      id: a1.id,
      tenantId: A,
      task: "text.generate",
      audience: "staff",
      promptVersion: "deck-wording.v1",
      input: { room: "Living" },
      attempt: 1,
      context: {
        aiEnabled: true,
        aiPolicy: "groq_only",
        tenantRegion: "IN",
        actorCountry: "DE",
        consented: true,
      },
    });
    const second = await claim();
    expect(second).toMatchObject({
      id: b1.id,
      tenantId: B,
      audience: "visitor",
      context: { tenantRegion: "AE", actorCountry: null, consented: false },
    });
    expect((await claim())?.id).toBe(a2.id);
    // The workspace's switch is read when a job is handed out, so switching off reaches what was waiting.
    await pool.query("UPDATE platform.tenants SET ai_enabled = false, ai_policy = 'off' WHERE id = $1", [A]);
    const last = await claim();
    expect(last).toMatchObject({ id: a3.id, context: { aiEnabled: false, aiPolicy: "off" } });
    expect(await claim()).toBeNull();
    await pool.query("UPDATE platform.tenants SET ai_enabled = true, ai_policy = 'groq_only' WHERE id = $1", [
      A,
    ]);

    // One workspace never sees another's jobs.
    expect(await db.withTenant(B, (tx) => findAiJob(tx, a1.id))).toBeNull();
    expect((await db.withTenant(B, (tx) => findRecentAiJobs(tx))).map((r) => r.id)).toEqual([b1.id]);
  });

  it("keeps the answer and a row for every call, once", async () => {
    await drain();
    const made = await add(A, { inputHash: hash("4") });
    await claim();
    const calls = [
      {
        provider: "groq" as const,
        model: "first",
        outcome: "rate_limited",
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 40,
      },
      {
        provider: "groq" as const,
        model: "second",
        outcome: "ok",
        inputTokens: 120,
        outputTokens: 30,
        latencyMs: 900,
      },
    ];
    const finish = () =>
      db.withTenant(A, (tx) =>
        finishAiJob(tx, {
          tenantId: A,
          id: made.id,
          outcome: "fallback",
          result: { text: "A calm living room" },
          provider: "groq",
          model: "second",
          regionExcluded: true,
          calls,
        }),
      );
    expect(await finish()).toMatchObject({
      id: made.id,
      status: "done",
      outcome: "fallback",
      result: { text: "A calm living room" },
      provider: "groq",
      model: "second",
      finalPath: null,
    });
    // Told a second time, nothing changes and no call is counted again.
    expect(await finish()).toBeNull();
    const usage = await pool.query(
      "SELECT model, outcome, input_tokens, output_tokens, latency_ms, task, prompt_version FROM app.ai_usage WHERE job_id = $1 ORDER BY latency_ms",
      [made.id],
    );
    expect(usage.rows).toEqual([
      {
        model: "first",
        outcome: "rate_limited",
        input_tokens: 0,
        output_tokens: 0,
        latency_ms: 40,
        task: "text.generate",
        prompt_version: "deck-wording.v1",
      },
      {
        model: "second",
        outcome: "ok",
        input_tokens: 120,
        output_tokens: 30,
        latency_ms: 900,
        task: "text.generate",
        prompt_version: "deck-wording.v1",
      },
    ]);
    // Another workspace's job cannot be finished from here.
    const other = await add(B, { inputHash: hash("5") });
    await claim();
    expect(
      await db.withTenant(A, (tx) =>
        finishAiJob(tx, {
          tenantId: A,
          id: other.id,
          outcome: "final",
          finalPath: "manual",
          reason: null,
          regionExcluded: false,
          calls: [],
        }),
      ),
    ).toBeNull();
    expect(
      await db.withTenant(B, (tx) =>
        finishAiJob(tx, {
          tenantId: B,
          id: other.id,
          outcome: "final",
          finalPath: "feature_hidden",
          reason: "no_provider",
          regionExcluded: false,
          calls: [],
        }),
      ),
    ).toMatchObject({
      status: "final",
      finalPath: "feature_hidden",
      reason: "no_provider",
      outcome: null,
      result: null,
    });
  });

  it("finds the answer that was given to the same question, and answers from it without a call", async () => {
    const same = { task: "text.generate" as const, inputHash: hash("4") };
    const found = await db.withTenant(A, (tx) => findSameAiAnswer(tx, same));
    expect(found).toMatchObject({ outcome: "fallback", result: { text: "A calm living room" } });
    if (!found) throw new Error("no answer found");
    // Not another task's answer, not another workspace's, and not a question that was never answered.
    expect(
      await db.withTenant(A, (tx) => findSameAiAnswer(tx, { ...same, task: "moderation.check" })),
    ).toBeNull();
    expect(await db.withTenant(B, (tx) => findSameAiAnswer(tx, same))).toBeNull();
    expect(
      await db.withTenant(A, (tx) => findSameAiAnswer(tx, { ...same, inputHash: hash("9") })),
    ).toBeNull();

    const again = await db.withTenant(A, (tx) =>
      answerAiJobFrom(tx, job(A, { inputHash: hash("4") }), found),
    );
    expect(again).toMatchObject({
      status: "done",
      outcome: "cached",
      result: { text: "A calm living room" },
      provider: "groq",
      model: "second",
    });
    expect(again.finishedAt).toBeInstanceOf(Date);
    const kept = await pool.query("SELECT cached_from FROM app.ai_jobs WHERE id = $1", [again.id]);
    expect(kept.rows[0].cached_from).toBe(found.id);
    // The answer a model gave stays the source, however often it is used again.
    expect((await db.withTenant(A, (tx) => findSameAiAnswer(tx, same)))?.id).toBe(found.id);
    // Nothing was put in the queue for it.
    await drain();
    expect((await db.withTenant(A, (tx) => findAiJob(tx, again.id)))?.status).toBe("done");
  });

  it("records a job nobody is asked about, with what is offered instead", async () => {
    const refused = await db.withTenant(B, (tx) =>
      refuseAiJob(tx, {
        ...job(B, { consented: false, subject: { kind: "floor_plan", id: randomUUID() } }),
        finalPath: "manual",
        reason: "consent_declined",
      }),
    );
    expect(refused).toMatchObject({
      status: "final",
      finalPath: "manual",
      reason: "consent_declined",
      subjectKind: "floor_plan",
    });
    expect(await claim()).toBeNull();
  });

  it("hands a job out again when it broke or its worker went silent, and gives up after three times", async () => {
    await drain();
    const made = await add(A, { inputHash: hash("6") });
    const release = () => db.withTenant(A, (tx) => releaseAiJob(tx, { id: made.id, error: "boom" }));
    expect(await release()).toBeNull(); // not running yet
    expect((await claim())?.attempt).toBe(1);
    expect(await release()).toBe("waiting");
    expect((await claim())?.attempt).toBe(2);
    // A worker that never came back: after a quarter of an hour the job waits again.
    await pool.query("UPDATE app.ai_jobs SET started_at = now() - interval '16 minutes' WHERE id = $1", [
      made.id,
    ]);
    expect(await claim()).toMatchObject({ id: made.id, attempt: 3 });
    expect(await release()).toBe("failed");
    const row = await pool.query(
      "SELECT status, error, finished_at IS NOT NULL AS ended FROM app.ai_jobs WHERE id = $1",
      [made.id],
    );
    expect(row.rows).toEqual([{ status: "failed", error: "boom", ended: true }]);

    const lost = await add(A, { inputHash: hash("7") });
    for (const attempt of [1, 2, 3]) {
      expect((await claim())?.attempt).toBe(attempt);
      await pool.query("UPDATE app.ai_jobs SET started_at = now() - interval '16 minutes' WHERE id = $1", [
        lost.id,
      ]);
    }
    expect(await claim()).toBeNull();
    expect((await db.withTenant(A, (tx) => findAiJob(tx, lost.id)))?.status).toBe("failed");
  });

  it("adds up how a workspace's jobs ended and what its calls used", async () => {
    const all = { from: new Date(Date.now() - 3_600_000), to: new Date(Date.now() + 60_000) };
    const a = await db.withTenant(A, (tx) => summariseAiUsage(tx, all));
    expect(a.calls).toEqual([
      {
        task: "text.generate",
        provider: "groq",
        model: "first",
        outcome: "rate_limited",
        calls: 1,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 40,
      },
      {
        task: "text.generate",
        provider: "groq",
        model: "second",
        outcome: "ok",
        calls: 1,
        inputTokens: 120,
        outputTokens: 30,
        latencyMs: 900,
      },
    ]);
    const count = (status: string, outcome: string | null) =>
      a.jobs.filter((j) => j.status === status && j.outcome === outcome).reduce((n, j) => n + j.jobs, 0);
    expect(count("done", "fallback")).toBe(1);
    expect(count("done", "cached")).toBe(1);
    expect(count("failed", null)).toBe(2);
    const b = await db.withTenant(B, (tx) => summariseAiUsage(tx, all));
    expect(b.calls).toEqual([]);
    expect(
      b.jobs
        .filter((j) => j.status === "final")
        .map((j) => j.reason)
        .sort(),
    ).toEqual(["consent_declined", "no_provider"]);
    // Nothing in a window before any of it.
    const before = await db.withTenant(A, (tx) =>
      summariseAiUsage(tx, { from: new Date(0), to: new Date(1) }),
    );
    expect(before).toEqual({ jobs: [], calls: [] });
  });
});
