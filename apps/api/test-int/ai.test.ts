import { CONSENT_TEXT_VERSIONS, type Allowlist, type Env } from "@designos/config";
import type { AiJobRow } from "@designos/db";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promptsDir } from "@designos/ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiJobs, type AiQuestion } from "../src/ai/ai-jobs.service.js";
import type { JobQueue } from "../src/imports/job-queue.js";
import { requestContext } from "../src/tenancy/tenant-context.js";
import { TenantDb } from "../src/tenancy/tenant-db.service.js";
import { AI_ALLOWLIST, ENV, JOB_QUEUE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
// The real prompt for a room's words, and made-up ones for the other tasks, in a folder of this test's own.
const PROMPTS = mkdtempSync(join(tmpdir(), "ai-prompts-"));
copyFileSync(join(promptsDir(), "deck-wording.v1"), join(PROMPTS, "deck-wording.v1"));
writeFileSync(
  join(PROMPTS, "deck-wording.v2"),
  "task: text.generate\n--- human\nDescribe {room} in the {style} style.",
);
writeFileSync(
  join(PROMPTS, "floorplan-read.v1"),
  "task: floorplan.read\n--- human\nList the rooms of the plan.",
);
writeFileSync(join(PROMPTS, "moderation.v1"), "task: moderation.check\n--- human\nMay this be shown? {room}");
const WORDS = { language: "English", kind: "living room", chosen: "flooring: oak", items: "sofa", notes: "" };
const TOKEN = "made-up-worker-token-".repeat(3);
const RUN = String(Date.now()).slice(-6);
const DESIGNER = `ai-designer-${RUN}@blacker.example`;
const OTHER = `ai-other-${RUN}@blacker.example`;
const ADMIN = "admin@blacker.example";
const tenants = new Map<string, string>();
// Model names are never written in a test: they come from the approved file (Rule 3).
let first = "";
let second = "";
const queued: { name: string; data: Record<string, unknown>; queue: string | undefined }[] = [];
let queueDown = false;
const queue: JobQueue = {
  enqueue: (name, data, to) => {
    if (queueDown) return Promise.reject(new Error("the queue is down"));
    queued.push({ name, data, queue: to });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const call = (method: "get" | "post", path: string, email: string, slug = "blacker") =>
  h.http()[method](`/t/${slug}${path}`).set("Host", PLATFORM).set(h.as(email));
const worker = (path: string, token: string | null = TOKEN) => {
  const req = h.http().post(`/internal/ai${path}`).set("Host", PLATFORM);
  return token === null ? req : req.set("Authorization", `Bearer ${token}`);
};
/** Asks as a feature's controller would: inside a request of that person in that workspace. */
const ask = (email: string, q: Partial<AiQuestion> = {}, slug = "blacker"): Promise<AiJobRow> =>
  requestContext.run(
    {
      requestId: `test-${RUN}`,
      tenant: { id: tenants.get(slug) ?? "", slug, source: "path" },
      principal: { userId: h.userId(email), email },
    },
    () =>
      h.app.get(AiJobs).ask({
        task: "text.generate",
        audience: "staff",
        promptVersion: "deck-wording.v1",
        input: { room: `Living ${RUN}`, style: "modern", ...WORDS },
        ...q,
      }),
  );
/** Takes whatever an earlier run left waiting, so that what is handed out next is this test's own. */
async function drain(): Promise<void> {
  for (;;) {
    const res = await worker("/claim").expect(200);
    if (res.body.job === null) return;
  }
}
const consent = (email: string, decision: "granted" | "declined") =>
  call("post", "/consents", email)
    .send({
      purpose: "ai_free_tier_data_use",
      decision,
      textVersion: CONSENT_TEXT_VERSIONS.ai_free_tier_data_use,
      locale: "en",
      providers: ["groq", "google-ai-studio"],
    })
    .expect(201);

beforeAll(async () => {
  h = await startApp({
    // Small allowances, so that the end of each can be reached.
    env: {
      AI_WORKER_TOKEN: TOKEN,
      AI_PROMPTS_DIR: PROMPTS,
      AI_MODERATION_MONTHLY_CAP: "5",
      AI_GROQ_DAILY_CALLS: "3",
    },
    configure: (b) => b.overrideProvider(JOB_QUEUE).useValue(queue),
  });
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(OTHER, "Oviya Other", "blacker", "designer");
  for (const row of (await h.pool.query("SELECT id, slug FROM platform.tenants")).rows)
    tenants.set(row.slug as string, row.id as string);
  const approved = h.app.get<Allowlist>(AI_ALLOWLIST);
  [first = "", second = ""] = approved.providers.groq.models;
  // The counters start from nothing, whatever an earlier run left.
  await h.pool.query("DELETE FROM platform.quota_counters WHERE scope = 'ai'");
  await drain();
});

afterAll(async () => {
  await h.close();
});

describe("the AI worker's addresses", () => {
  it("do not exist for anyone who does not show the worker's token", async () => {
    await worker("/claim", null).expect(404);
    await worker("/claim", "x".repeat(60)).expect(404);
    // Not for a signed-in person, whatever their role, and not under a workspace's address.
    await h.http().post("/internal/ai/claim").set("Host", PLATFORM).set(h.as(ADMIN)).expect(404);
    await h
      .http()
      .post("/t/blacker/internal/ai/claim")
      .set("Host", PLATFORM)
      .set("Authorization", `Bearer ${TOKEN}`)
      .expect(404);
    expect((await worker("/claim").expect(200)).body).toEqual({ job: null });
  });
});

describe("asking AI", () => {
  let jobId = "";

  it("ends at once on the manual path until the person has accepted the disclosure", async () => {
    const status = await call("get", "/ai/status", DESIGNER).expect(200);
    expect(status.body).toEqual({
      available: true,
      enabled: true,
      policy: "on",
      workerSet: true,
      consent: "none",
      consentTextVersion: CONSENT_TEXT_VERSIONS.ai_free_tier_data_use,
      canUse: true,
      canManage: false,
    });
    const refused = await ask(DESIGNER);
    expect(refused).toMatchObject({
      status: "final",
      finalPath: "feature_hidden",
      reason: "consent_declined",
      result: null,
      provider: null,
    });
    await consent(DESIGNER, "declined");
    expect((await call("get", "/ai/status", DESIGNER).expect(200)).body.consent).toBe("declined");
    expect((await ask(DESIGNER)).reason).toBe("consent_declined");
    expect(queued).toEqual([]);
    expect((await worker("/claim").expect(200)).body.job).toBeNull();
  });

  it("records the job and wakes the worker once the disclosure is accepted", async () => {
    await consent(DESIGNER, "granted");
    expect((await call("get", "/ai/status", DESIGNER).expect(200)).body.consent).toBe("granted");
    const made = await ask(DESIGNER, {
      actorCountry: "IN",
      subject: { kind: "design", id: tenants.get("blacker") ?? "" },
    });
    jobId = made.id;
    expect(made).toMatchObject({ status: "waiting", outcome: null, result: null, subjectKind: "design" });
    expect(queued).toEqual([
      { name: "ai-job", data: { tenantId: tenants.get("blacker"), jobId }, queue: "ai" },
    ]);
    const seen = await call("get", `/ai/jobs/${jobId}`, DESIGNER).expect(200);
    expect(seen.body).toMatchObject({ id: jobId, task: "text.generate", status: "waiting", finalPath: null });
    // Somebody else's job is not shown to a colleague, but to whoever looks after AI in the workspace.
    await call("get", `/ai/jobs/${jobId}`, OTHER).expect(404);
    await call("get", `/ai/jobs/${jobId}`, ADMIN).expect(200);
    await call("get", `/ai/jobs/${jobId}`, "admin@test-interiors.example", "test-interiors").expect(404);
  });

  it("hands the job to the worker with what its router decides on", async () => {
    const res = await worker("/claim").expect(200);
    expect(res.body.job).toEqual({
      id: jobId,
      tenantId: tenants.get("blacker"),
      task: "text.generate",
      audience: "staff",
      promptVersion: "deck-wording.v1",
      input: { room: `Living ${RUN}`, style: "modern", ...WORDS },
      attempt: 1,
      context: { aiEnabled: true, aiPolicy: "on", tenantRegion: "IN", actorCountry: "IN", consented: true },
    });
    expect((await worker("/claim").expect(200)).body.job).toBeNull();
    const audit = await h.pool.query(
      "SELECT actor_kind, after FROM app.audit_events WHERE action = 'system.ai.job_taken' AND entity_id = $1",
      [jobId],
    );
    expect(audit.rows).toEqual([{ actor_kind: "system", after: { attempt: 1 } }]);
    expect((await call("get", `/ai/jobs/${jobId}`, DESIGNER).expect(200)).body.status).toBe("running");
  });

  it("refuses a report that names a model outside the approved list, and keeps nothing of it", async () => {
    const report = {
      tenantId: tenants.get("blacker"),
      outcome: "ok",
      result: { text: "A calm living room" },
      provider: "groq",
      model: first,
      calls: [
        {
          provider: "groq",
          model: "some/other-model",
          outcome: "ok",
          inputTokens: 10,
          outputTokens: 5,
          latencyMs: 300,
        },
      ],
    };
    const res = await worker(`/jobs/${jobId}/finish`).send(report).expect(422);
    expect(res.body.error).toMatchObject({
      code: "unapproved_model",
      details: { unapproved: ["groq:some/other-model"] },
    });
    await worker(`/jobs/${jobId}/finish`)
      .send({ ...report, model: "some/other-model", calls: [] })
      .expect(422);
    // A model of one provider under the other's name is not approved either.
    await worker(`/jobs/${jobId}/finish`)
      .send({ ...report, provider: "google-ai-studio", calls: [] })
      .expect(422);
    await worker(`/jobs/${jobId}/finish`)
      .send({ ...report, calls: [], result: undefined })
      .expect(400);
    expect((await call("get", `/ai/jobs/${jobId}`, DESIGNER).expect(200)).body.status).toBe("running");
    const usage = await h.pool.query("SELECT count(*)::int AS n FROM app.ai_usage WHERE job_id = $1", [
      jobId,
    ]);
    expect(usage.rows[0].n).toBe(0);
  });

  it("keeps the answer and every call the worker made, once", async () => {
    const report = {
      tenantId: tenants.get("blacker"),
      outcome: "fallback",
      result: { text: "A calm living room" },
      provider: "groq",
      model: second,
      calls: [
        { provider: "groq", model: first, outcome: "rate_limited", latencyMs: 40 },
        {
          provider: "groq",
          model: second,
          outcome: "ok",
          inputTokens: 120,
          outputTokens: 30,
          latencyMs: 900,
        },
      ],
    };
    // Another workspace's name on the report finds no such job there.
    const elsewhere = await worker(`/jobs/${jobId}/finish`)
      .send({ ...report, tenantId: tenants.get("test-interiors") })
      .expect(200);
    expect(elsewhere.body).toEqual({ recorded: false });
    expect((await worker(`/jobs/${jobId}/finish`).send(report).expect(200)).body).toEqual({ recorded: true });
    expect((await worker(`/jobs/${jobId}/finish`).send(report).expect(200)).body).toEqual({
      recorded: false,
    });

    const seen = await call("get", `/ai/jobs/${jobId}`, DESIGNER).expect(200);
    expect(seen.body).toMatchObject({
      status: "done",
      outcome: "fallback",
      result: { text: "A calm living room" },
      provider: "groq",
      model: second,
      finalPath: null,
      reason: null,
    });
    expect(seen.body.finishedAt).toEqual(expect.any(String));
    const usage = await h.pool.query(
      "SELECT model, outcome, input_tokens, output_tokens FROM app.ai_usage WHERE job_id = $1 ORDER BY latency_ms",
      [jobId],
    );
    expect(usage.rows).toEqual([
      { model: first, outcome: "rate_limited", input_tokens: 0, output_tokens: 0 },
      { model: second, outcome: "ok", input_tokens: 120, output_tokens: 30 },
    ]);
    // The audit trail says what happened, never what was asked or answered.
    const audit = await h.pool.query(
      "SELECT after FROM app.audit_events WHERE action = 'system.ai.job_finished' AND entity_id = $1",
      [jobId],
    );
    expect(audit.rows).toEqual([
      {
        after: {
          status: "done",
          outcome: "fallback",
          finalPath: null,
          reason: null,
          provider: "groq",
          model: second,
          calls: 2,
        },
      },
    ]);
  });

  it("answers the same question from the answer it has, without a call", async () => {
    queued.length = 0;
    await consent(OTHER, "granted");
    // The same words in another order, asked by a colleague: still the same question.
    const again = await ask(OTHER, { input: { ...WORDS, style: "modern", room: `Living ${RUN}` } });
    expect(again).toMatchObject({
      status: "done",
      outcome: "cached",
      result: { text: "A calm living room" },
      provider: "groq",
      model: second,
    });
    expect(queued).toEqual([]);
    expect((await worker("/claim").expect(200)).body.job).toBeNull();
    // Another prompt, another task or other words are other questions.
    for (const other of [
      { promptVersion: "deck-wording.v2" },
      { task: "moderation.check" as const, promptVersion: "moderation.v1" },
      { input: { room: `Living ${RUN}`, style: "classic", ...WORDS } },
    ])
      expect((await ask(OTHER, other)).status).toBe("waiting");
    expect(queued).toHaveLength(3);
    // What marks a question as the same may be something else than its words: a picture's own hash.
    const picture = { task: "floorplan.read" as const, promptVersion: "floorplan-read.v1" };
    const one = await ask(OTHER, {
      ...picture,
      input: { attachmentId: "a" },
      sameAs: { sha256: `f-${RUN}` },
    });
    expect(one.status).toBe("waiting");
    await drain();
    await worker(`/jobs/${one.id}/finish`)
      .send({
        tenantId: tenants.get("blacker"),
        outcome: "ok",
        result: { rooms: [] },
        provider: "groq",
        model: second,
      })
      .expect(200);
    const two = await ask(DESIGNER, {
      ...picture,
      input: { attachmentId: "b" },
      sameAs: { sha256: `f-${RUN}` },
    });
    expect(two).toMatchObject({ status: "done", outcome: "cached", result: { rooms: [] } });
  });

  it("refuses a question that could never be answered, before anything is recorded", async () => {
    queued.length = 0;
    await expect(ask(DESIGNER, { promptVersion: "no-such-prompt.v1" })).rejects.toThrow(/no such prompt/);
    await expect(ask(DESIGNER, { promptVersion: "../deck-wording.v1" })).rejects.toThrow(
      /not a prompt's name/,
    );
    await expect(ask(DESIGNER, { task: "moderation.check" })).rejects.toThrow(
      /deck-wording.v1 is a prompt for text.generate, not for moderation.check/,
    );
    await expect(ask(DESIGNER, { input: { room: "Living" } })).rejects.toThrow(
      /deck-wording.v1 needs chosen, items, kind, language, notes, style/,
    );
    expect(queued).toEqual([]);
  });

  it("offers the manual path where AI is not switched on for the workspace, or its policy is off", async () => {
    queued.length = 0;
    const admin = "admin@test-interiors.example";
    const status = await call("get", "/ai/status", admin, "test-interiors").expect(200);
    expect(status.body).toMatchObject({ available: false, enabled: false, policy: "off", canManage: true });
    // Whether the notice was accepted does not matter there: the switch comes first. (No consent is recorded in
    // that workspace: another test file counts on it having none.)
    const off = await ask(
      admin,
      { task: "floorplan.read", promptVersion: "floorplan-read.v1" },
      "test-interiors",
    );
    expect(off).toMatchObject({ status: "final", finalPath: "manual", reason: "ai_not_enabled" });

    await h.pool.query("UPDATE platform.tenants SET ai_policy = 'off' WHERE slug = 'blacker'");
    try {
      expect((await call("get", "/ai/status", DESIGNER).expect(200)).body).toMatchObject({
        available: false,
        enabled: true,
        policy: "off",
      });
      const policy = await ask(DESIGNER, { task: "moderation.check", promptVersion: "moderation.v1" });
      expect(policy).toMatchObject({ status: "final", finalPath: "staff_review", reason: "policy_off" });
    } finally {
      await h.pool.query("UPDATE platform.tenants SET ai_policy = 'on' WHERE slug = 'blacker'");
    }
    expect(queued).toEqual([]);
  });

  it("ends at once on the manual path on a server where no worker can be let in", async () => {
    queued.length = 0;
    // The same service as it is on a server without AI_WORKER_TOKEN: a job there would wait for ever.
    const bare = new AiJobs(h.app.get(TenantDb), queue, h.app.get<Allowlist>(AI_ALLOWLIST), {
      ...h.app.get<Env>(ENV),
      AI_WORKER_TOKEN: undefined,
    });
    const made = await requestContext.run(
      {
        requestId: `test-${RUN}`,
        tenant: { id: tenants.get("blacker") ?? "", slug: "blacker", source: "path" },
        principal: { userId: h.userId(DESIGNER), email: DESIGNER },
      },
      () =>
        bare.ask({
          task: "text.generate",
          audience: "staff",
          promptVersion: "deck-wording.v1",
          input: { room: `Study ${RUN}`, style: "modern", ...WORDS },
        }),
    );
    expect(made).toMatchObject({ status: "final", finalPath: "feature_hidden", reason: "ai_not_set_up" });
    expect(queued).toEqual([]);
  });

  it("lets a job wait when the worker cannot be woken, and hands it out again when it broke", async () => {
    await drain();
    queueDown = true;
    const made = await ask(DESIGNER, {
      input: { room: `Kitchen ${RUN}`, style: "modern", ...WORDS },
    }).finally(() => {
      queueDown = false;
    });
    expect(made.status).toBe("waiting");
    const body = { tenantId: tenants.get("blacker"), error: "the worker fell over" };
    expect((await worker(`/jobs/${made.id}/release`).send(body).expect(200)).body).toEqual({ status: null });
    for (const [attempt, after] of [
      [1, "waiting"],
      [2, "waiting"],
      [3, "failed"],
    ] as const) {
      expect((await worker("/claim").expect(200)).body.job).toMatchObject({ id: made.id, attempt });
      expect((await worker(`/jobs/${made.id}/release`).send(body).expect(200)).body).toEqual({
        status: after,
      });
    }
    // Given up: the person is offered what the task falls back to.
    const seen = await call("get", `/ai/jobs/${made.id}`, DESIGNER).expect(200);
    expect(seen.body).toMatchObject({
      status: "failed",
      finalPath: "feature_hidden",
      reason: "failed",
      result: null,
    });
    const audit = await h.pool.query(
      "SELECT after FROM app.audit_events WHERE action = 'system.ai.job_released' AND entity_id = $1 ORDER BY created_at",
      [made.id],
    );
    expect(audit.rows.map((r) => (r.after as { status: string }).status)).toEqual([
      "waiting",
      "waiting",
      "failed",
    ]);
  });

  it("stops at the workspace's allowance for the month, and says so at 80% and when the last one is used", async () => {
    const counter = (key: string) =>
      h.pool
        .query(
          "SELECT used::int, cap::int FROM platform.quota_counters WHERE scope = 'ai' AND key = $1 AND tenant_id = $2",
          [key, tenants.get("blacker")],
        )
        .then((r) => r.rows[0] as { used: number; cap: number } | undefined);
    // An answer taken from an earlier one costs nothing.
    const before = await counter("text.generate");
    expect((await ask(DESIGNER)).outcome).toBe("cached");
    expect(await counter("text.generate")).toEqual(before);

    await h.pool.query("DELETE FROM platform.quota_counters WHERE scope = 'ai' AND key = 'moderation.check'");
    const since = (await h.pool.query("SELECT now() AS at")).rows[0].at as Date;
    const check = (n: number) =>
      ask(DESIGNER, {
        task: "moderation.check",
        promptVersion: "moderation.v1",
        input: { room: `Upload ${RUN} ${String(n)}` },
      });
    for (const n of [1, 2, 3, 4, 5]) expect((await check(n)).status).toBe("waiting");
    expect(await counter("moderation.check")).toEqual({ used: 5, cap: 5 });
    const refused = await check(6);
    expect(refused).toMatchObject({ status: "final", finalPath: "staff_review", reason: "allowance_used" });
    expect(await counter("moderation.check")).toEqual({ used: 5, cap: 5 });
    // Told twice, to those who look after the workspace: at four of five, and at five of five.
    const told = await h.pool.query(
      `SELECT DISTINCT detail FROM app.notifications
        WHERE kind = 'quota_warning' AND subject = 'ai:moderation.check' AND created_at >= $1 ORDER BY detail`,
      [since],
    );
    expect(told.rows.map((r) => r.detail)).toEqual([
      { used: 4, cap: 5 },
      { used: 5, cap: 5 },
    ]);
    const audit = await h.pool.query(
      `SELECT action, after FROM app.audit_events
        WHERE entity_type = 'quota' AND entity_id LIKE 'ai:moderation.check:%' AND created_at >= $1 ORDER BY created_at`,
      [since],
    );
    expect(audit.rows).toEqual([
      { action: "system.quota.80_percent", after: { used: 4, cap: 5 } },
      { action: "system.quota.used_up", after: { used: 5, cap: 5 } },
    ]);
    await drain();
  });

  it("counts every call against the provider's allowance that all workspaces share", async () => {
    await worker("/pool", null).send({ provider: "groq" }).expect(404);
    await worker("/pool").send({ provider: "elsewhere" }).expect(400);
    for (const used of [1, 2, 3])
      expect((await worker("/pool").send({ provider: "groq" }).expect(200)).body).toEqual({
        allowed: true,
        used,
        cap: 3,
      });
    expect((await worker("/pool").send({ provider: "groq" }).expect(200)).body).toEqual({
      allowed: false,
      used: 3,
      cap: 3,
    });
    // The other provider has its own.
    const google = await worker("/pool").send({ provider: "google-ai-studio" }).expect(200);
    expect(google.body).toMatchObject({ allowed: true, used: 1 });
    // The counter belongs to no workspace.
    const rows = await h.pool.query(
      "SELECT tenant_id, key, used::int FROM platform.quota_counters WHERE scope = 'ai' AND tenant_id IS NULL ORDER BY key",
    );
    expect(rows.rows).toEqual([
      { tenant_id: null, key: "google-ai-studio", used: 1 },
      { tenant_id: null, key: "groq", used: 3 },
    ]);
  });

  it("lets whoever looks after AI choose the workspace's policy, and nobody else", async () => {
    const put = (email: string, policy: string, slug = "blacker") =>
      h.http().put(`/t/${slug}/ai/policy`).set("Host", PLATFORM).set(h.as(email)).send({ policy });
    await put(DESIGNER, "off").expect(403);
    await put(ADMIN, "local_only").expect(400);
    try {
      expect((await put(ADMIN, "groq_only").expect(200)).body).toEqual({ policy: "groq_only" });
      expect((await call("get", "/ai/status", DESIGNER).expect(200)).body).toMatchObject({
        available: true,
        policy: "groq_only",
      });
      // The other workspace's policy is its own, and the pilot's switch is not something a workspace turns.
      const other = await h.pool.query(
        "SELECT slug, ai_policy, ai_enabled FROM platform.tenants ORDER BY slug",
      );
      expect(other.rows).toEqual([
        { slug: "blacker", ai_policy: "groq_only", ai_enabled: true },
        { slug: "test-interiors", ai_policy: "off", ai_enabled: false },
      ]);
      // A job that was waiting is decided by the policy as it stands when it is handed out.
      await drain();
      const made = await ask(DESIGNER, { input: { room: `Dining ${RUN}`, style: "modern", ...WORDS } });
      expect((await put(ADMIN, "off").expect(200)).body).toEqual({ policy: "off" });
      const handed = await worker("/claim").expect(200);
      expect(handed.body.job).toMatchObject({ id: made.id, context: { aiEnabled: true, aiPolicy: "off" } });
      const audit = await h.pool.query(
        "SELECT after FROM app.audit_events WHERE action = 'PUT /ai/policy' AND tenant_id = $1 ORDER BY created_at DESC LIMIT 2",
        [tenants.get("blacker")],
      );
      expect(audit.rows.map((r) => r.after)).toEqual([{ policy: "off" }, { policy: "groq_only" }]);
    } finally {
      await put(ADMIN, "on").expect(200);
    }
  });

  it("shows what was used to whoever looks after AI in the workspace", async () => {
    await call("get", "/ai/usage", DESIGNER).expect(403);
    await call("get", "/ai/usage?days=0", ADMIN).expect(400);
    const usage = await call("get", "/ai/usage?days=1", ADMIN).expect(200);
    expect(usage.body.days).toBe(1);
    const calls = usage.body.calls as {
      model: string;
      outcome: string;
      calls: number;
      inputTokens: number;
    }[];
    expect(
      calls.find((c) => c.model === first && c.outcome === "rate_limited")?.calls,
    ).toBeGreaterThanOrEqual(1);
    const answered = calls.filter((c) => c.model === second && c.outcome === "ok");
    expect(answered.reduce((n, c) => n + c.inputTokens, 0)).toBeGreaterThanOrEqual(120);
    const jobs = usage.body.jobs as {
      status: string;
      outcome: string | null;
      reason: string | null;
      jobs: number;
    }[];
    // One answered from an earlier answer for each of the two tasks that were asked twice.
    const cached = jobs.filter((j) => j.outcome === "cached").reduce((n, j) => n + j.jobs, 0);
    expect(cached).toBeGreaterThanOrEqual(2);
    // Added up over the tasks: other test files ask about other tasks in the same workspace.
    const declined = jobs.filter((j) => j.reason === "consent_declined").reduce((n, j) => n + j.jobs, 0);
    expect(declined).toBeGreaterThanOrEqual(2);
    const recent = usage.body.recent as Record<string, unknown>[];
    expect(recent.length).toBeGreaterThan(0);
    // The list says what happened, not what was answered.
    for (const row of recent) expect(row).not.toHaveProperty("result");
    // The other workspace sees only its own.
    const theirs = await call("get", "/ai/usage", "admin@test-interiors.example", "test-interiors").expect(
      200,
    );
    expect(theirs.body.calls).toEqual([]);
    expect((theirs.body.jobs as { reason: string | null }[]).map((j) => j.reason)).toEqual([
      "ai_not_enabled",
    ]);
  });
});
