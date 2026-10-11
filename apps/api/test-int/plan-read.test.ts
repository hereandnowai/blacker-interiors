import { createHash } from "node:crypto";
import { CONSENT_TEXT_VERSIONS, planReadingKey, type Allowlist } from "@designos/config";
import { savePlanFinding, type Db } from "@designos/db";
import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { AI_ALLOWLIST, DB, JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
let db: Db;
let tenantId = "";
let model = "";
const TOKEN = "made-up-worker-token-".repeat(3);
const RUN = String(Date.now()).slice(-6);
const DESIGNER = `read-designer-${RUN}@blacker.example`;
const NO_NOTICE = `read-nonotice-${RUN}@blacker.example`;
const SITE = `read-site-${RUN}@blacker.example`;
const MANAGER = `read-manager-${RUN}@blacker.example`;
const PM = `read-pm-${RUN}@blacker.example`;
let projectId = "";
const store = createMemoryStore();
const queued: { name: string; queue: string | undefined }[] = [];
const queue: JobQueue = {
  enqueue: (name, _data, to) => {
    queued.push({ name, queue: to });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const png = (tag: string) =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`${RUN}${tag}`)]);
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const call = (method: "get" | "post" | "put", path: string, email: string) =>
  h.http()[method](`/t/blacker${path}`).set("Host", PLATFORM).set(h.as(email));
const worker = (method: "get" | "post", path: string, token: string | null = TOKEN) => {
  const req = h.http()[method](`/internal/ai${path}`).set("Host", PLATFORM);
  return token === null ? req : req.set("Authorization", `Bearer ${token}`);
};
let pictures = 0;
/** A plan with a picture and a reading whose covered copy is there, as the worker leaves it. */
async function readyReading(covered: Buffer): Promise<{ planId: string; readingId: string }> {
  const planId = (
    await call("post", `/projects/${projectId}/floor-plans`, DESIGNER)
      .send({ name: `Plan ${String(++pictures)}` })
      .expect(201)
  ).body.id as string;
  await call(
    "post",
    `/floor-plans/${planId}/picture/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c${String(10 + pictures)}`,
    DESIGNER,
  )
    .set("Content-Type", "image/png")
    .set("X-File-Name", "Plan.png")
    .send(png(`original-${String(pictures)}`))
    .expect(200);
  const readingId = (await call("post", `/floor-plans/${planId}/readings`, DESIGNER).send({}).expect(202))
    .body.id as string;
  const preparedKey = planReadingKey(tenantId, readingId, "prepared");
  const coveredKey = planReadingKey(tenantId, readingId, "covered");
  await store.put(preparedKey, png("prepared"), "image/png");
  await store.put(coveredKey, covered, "image/png");
  await db.withTenant(tenantId, (tx) =>
    savePlanFinding(tx, {
      id: readingId,
      width: 1400,
      height: 900,
      preparedKey,
      found: [],
      confidence: 94,
      covered: { key: coveredKey, sha256: sha256(covered) },
    }),
  );
  return { planId, readingId };
}
const reading = async (planId: string, email = DESIGNER) =>
  (await call("get", `/floor-plans/${planId}/reading`, email).expect(200)).body.reading as Record<
    string,
    unknown
  >;
/** Takes whatever waits, and gives back the job that is about this reading. */
async function claimFor(readingId: string): Promise<Record<string, unknown>> {
  for (;;) {
    const job = (await worker("post", "/claim").expect(200)).body.job as {
      input?: { readingId?: string };
    } | null;
    if (job === null) throw new Error("no job for the reading was waiting");
    if (job.input?.readingId === readingId) return job;
  }
}
const READ = {
  rooms: [
    { name: "BED ROOM", type: "bedroom", width: `10'0"`, length: `12'0"`, sure: true },
    { name: "KITCHEN", type: "kitchen", width: "8'6\"", length: "ten", sure: true },
    { name: "TOILET", type: "toilet", sure: false },
  ],
  unit: "ft",
};

beforeAll(async () => {
  h = await startApp({
    env: { AI_WORKER_TOKEN: TOKEN },
    configure: (b) => b.overrideProvider(STORAGE).useValue(store).overrideProvider(JOB_QUEUE).useValue(queue),
  });
  db = h.app.get<Db>(DB);
  tenantId = (await h.pool.query("SELECT id FROM platform.tenants WHERE slug = 'blacker'")).rows[0]
    .id as string;
  model = h.app.get<Allowlist>(AI_ALLOWLIST).providers.groq.models[1] ?? "";
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(NO_NOTICE, "Nila Newcomer", "blacker", "designer");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Read client ${RUN}` })
    .expect(201);
  projectId = (
    await call("post", "/projects", MANAGER)
      .send({ name: `Read ${RUN}`, clientId: client.body.id })
      .expect(201)
  ).body.id as string;
  for (const email of [DESIGNER, NO_NOTICE, SITE, PM])
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
  await call("post", "/consents", DESIGNER)
    .send({
      purpose: "ai_free_tier_data_use",
      decision: "granted",
      textVersion: CONSENT_TEXT_VERSIONS.ai_free_tier_data_use,
      locale: "en",
      providers: ["groq", "google-ai-studio"],
    })
    .expect(201);
  await h.pool.query("DELETE FROM platform.quota_counters WHERE scope = 'ai' AND key = 'floorplan.read'");
  for (;;) if ((await worker("post", "/claim").expect(200)).body.job === null) break;
});

afterAll(async () => {
  await h.close();
});

describe("AI reads the rooms of a plan from its covered picture", () => {
  let planId = "";
  let readingId = "";
  let jobId = "";
  const covered = png("covered-one");

  it("is asked only about a reading that has its covered copy, by someone who may use AI", async () => {
    ({ planId, readingId } = await readyReading(covered));
    await call("post", `/plan-readings/${readingId}/read`, SITE).send().expect(403);
    queued.length = 0;
    const asked = await call("post", `/plan-readings/${readingId}/read`, DESIGNER).send().expect(202);
    expect(asked.body).toMatchObject({ id: readingId, status: "reading", rooms: null, canCover: false });
    expect(queued).toEqual([{ name: "ai-job", queue: "ai" }]);
    // Asked twice, the second time there is nothing ready to read.
    expect(
      (await call("post", `/plan-readings/${readingId}/read`, DESIGNER).send().expect(409)).body.error.code,
    ).toBe("reading_wrong_state");
  });

  it("hands the worker the covered copy and nothing else", async () => {
    const job = await claimFor(readingId);
    jobId = job.id as string;
    expect(job).toMatchObject({
      task: "floorplan.read",
      audience: "staff",
      promptVersion: "floorplan-read.v1",
      input: {
        readingId,
        hint: "Where a size has no unit mark, this firm's drawings are usually in feet and inches.",
      },
    });
    const picture = await worker("get", `/jobs/${jobId}/picture?tenantId=${tenantId}`).expect(200);
    expect(picture.headers["content-type"]).toBe("image/png");
    expect(Buffer.from(picture.body as Buffer).equals(covered)).toBe(true);
    // Not without the worker's token, not under another workspace's name, not for a job that is about no picture.
    await worker("get", `/jobs/${jobId}/picture?tenantId=${tenantId}`, null).expect(404);
    const other = (await h.pool.query("SELECT id FROM platform.tenants WHERE slug = 'test-interiors'"))
      .rows[0].id as string;
    await worker("get", `/jobs/${jobId}/picture?tenantId=${other}`).expect(404);
    await worker("get", `/jobs/00000000-0000-4000-8000-000000000000/picture?tenantId=${tenantId}`).expect(
      404,
    );
    await worker("get", `/jobs/${jobId}/picture`).expect(400);
    // If the stored copy is not the one that was recorded when it was covered, it is not handed out.
    const key = planReadingKey(tenantId, readingId, "covered");
    await store.put(key, png("something else"), "image/png");
    await worker("get", `/jobs/${jobId}/picture?tenantId=${tenantId}`).expect(404);
    await store.put(key, covered, "image/png");
  });

  it("shows what was read as a room list to check, with the lines that need a second look", async () => {
    expect(await reading(planId)).toMatchObject({ status: "reading", rooms: null });
    await worker("post", `/jobs/${jobId}/finish`)
      .send({
        tenantId,
        outcome: "ok",
        result: READ,
        provider: "groq",
        model,
        calls: [
          { provider: "groq", model, outcome: "ok", inputTokens: 900, outputTokens: 120, latencyMs: 2100 },
        ],
      })
      .expect(200);
    const read = await reading(planId);
    expect(read).toMatchObject({
      status: "read",
      reason: null,
      rooms: {
        rows: [
          { name: "BED ROOM", type: "bedroom", width: `10'0"`, length: `12'0"` },
          { name: "KITCHEN", type: "kitchen", width: "8'6\"", length: "ten" },
          { name: "TOILET", type: "toilet", width: "", length: "" },
        ],
        // A size that is no length, and a room the model was not sure of and that has no sizes.
        unsure: [1, 2],
        bareUnit: "ft",
      },
    });
    // The picture is no longer handed out once the reading is over.
    await worker("get", `/jobs/${jobId}/picture?tenantId=${tenantId}`).expect(404);
    const audit = await h.pool.query(
      "SELECT after FROM app.audit_events WHERE action = 'system.plan_reading.read' AND entity_id = $1",
      [readingId],
    );
    expect(audit.rows).toEqual([{ after: { rooms: 3 } }]);
  });

  it("becomes the plan only as a person corrected it, and says that nobody has checked it yet", async () => {
    const put = (rooms: unknown[], email = DESIGNER) =>
      call("put", `/floor-plans/${planId}/read-rooms`, email).send({ name: "Flat 213/4", rooms });
    await put([], SITE).expect(403);
    // The list as it was read cannot be taken: the kitchen's length is no length. Said line by line.
    const asRead = await put(
      READ.rooms.map((r) => ({ name: r.name, type: r.type, width: r.width ?? "", length: r.length ?? "" })),
    ).expect(400);
    expect(asRead.body.error).toMatchObject({ code: "room_list_invalid" });
    expect(asRead.body.error.details).toEqual(
      expect.arrayContaining([
        { index: 1, field: "length", code: "not_a_length" },
        { index: 2, field: "width", code: "missing" },
      ]),
    );
    const corrected = await put([
      { name: "Bed room", type: "bedroom", width: `10'0"`, length: `12'0"` },
      { name: "Kitchen", type: "kitchen", width: `8'6"`, length: `10'0"` },
      { name: "Toilet", type: "toilet", width: "5", length: "8" },
    ]).expect(200);
    expect(corrected.body).toMatchObject({
      name: "Flat 213/4",
      sourceKind: "form",
      status: "ai_unverified",
      roomCount: 3,
      // The drawing was still kept with the plan.
      picture: { fileName: "Plan.png" },
    });
    // The bare numbers of the last line were read in the unit the drawing showed: 5 ft by 8 ft is 40 sq.ft.
    const rooms = corrected.body.rooms as { name: string; area: string }[];
    expect(rooms.find((r) => r.name === "Toilet")?.area).toBe("40.00");
    // Someone who may says it was checked against the drawing: only then does it feed an estimate.
    await call("post", `/floor-plans/${planId}/verify`, SITE).expect(403);
    const verified = await call("post", `/floor-plans/${planId}/verify`, PM).expect(200);
    expect(verified.body.status).toBe("verified");
  });

  it("answers the same covered picture from the answer it has, without a call", async () => {
    queued.length = 0;
    const again = await readyReading(covered);
    const asked = await call("post", `/plan-readings/${again.readingId}/read`, DESIGNER).send().expect(202);
    expect(asked.body).toMatchObject({ status: "read", rooms: { unsure: [1, 2], bareUnit: "ft" } });
    // The covering job was queued for the new reading; nothing was queued for AI.
    expect(queued.filter((q) => q.queue === "ai")).toEqual([]);
    // A plan that has no reading that was read cannot take "read rooms".
    const bare = await readyReading(png("covered-bare"));
    expect(
      (
        await call("put", `/floor-plans/${bare.planId}/read-rooms`, DESIGNER)
          .send({ name: "x", rooms: [{ name: "Bed room", type: "bedroom", width: "10", length: "12" }] })
          .expect(409)
      ).body.error.code,
    ).toBe("no_reading");
  });

  it("ends by hand, with the reason, when AI may not be asked, does not answer, or answers with something else", async () => {
    // A person who has not accepted the notice: nothing is asked, and the reading says why.
    const unasked = await readyReading(png("covered-two"));
    queued.length = 0;
    const refused = await call("post", `/plan-readings/${unasked.readingId}/read`, NO_NOTICE)
      .send()
      .expect(202);
    expect(refused.body).toMatchObject({ status: "by_hand", reason: "consent_declined", rooms: null });
    expect(queued.filter((q) => q.queue === "ai")).toEqual([]);

    // Nobody answered.
    const unanswered = await readyReading(png("covered-three"));
    await call("post", `/plan-readings/${unanswered.readingId}/read`, DESIGNER).send().expect(202);
    const job = await claimFor(unanswered.readingId);
    await worker("post", `/jobs/${String(job.id)}/finish`)
      .send({ tenantId, outcome: "final", finalPath: "manual", reason: "all_failed" })
      .expect(200);
    expect(await reading(unanswered.planId)).toMatchObject({ status: "by_hand", reason: "all_failed" });

    // An answer that is not the rooms that were asked for is not taken as one.
    const odd = await readyReading(png("covered-four"));
    await call("post", `/plan-readings/${odd.readingId}/read`, DESIGNER).send().expect(202);
    const oddJob = await claimFor(odd.readingId);
    await worker("post", `/jobs/${String(oddJob.id)}/finish`)
      .send({
        tenantId,
        outcome: "ok",
        result: { rooms: [{ name: "GARAGE", type: "garage", sure: true }] },
        provider: "groq",
        model,
      })
      .expect(200);
    expect(await reading(odd.planId)).toMatchObject({
      status: "by_hand",
      reason: "invalid_answer",
      rooms: null,
    });
    const audit = await h.pool.query(
      "SELECT after FROM app.audit_events WHERE action = 'system.plan_reading.by_hand' AND entity_id = $1",
      [odd.readingId],
    );
    expect(audit.rows).toEqual([{ after: { reason: "invalid_answer" } }]);
  });
});
