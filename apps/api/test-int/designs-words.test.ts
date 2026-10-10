import { CONSENT_TEXT_VERSIONS, type Allowlist } from "@designos/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { AI_ALLOWLIST, JOB_QUEUE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const TOKEN = "made-up-worker-token-".repeat(3);
const RUN = String(Date.now()).slice(-6);
const DESIGNER = `words-designer-${RUN}@blacker.example`;
const OTHER = `words-other-${RUN}@blacker.example`;
const SITE = `words-site-${RUN}@blacker.example`;
const MANAGER = `words-manager-${RUN}@blacker.example`;
let designId = "";
let model = "";
const queued: { name: string; queue: string | undefined }[] = [];
const queue: JobQueue = {
  enqueue: (name, _data, to) => {
    queued.push({ name, queue: to });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const call = (method: "get" | "post", path: string, email: string) =>
  h.http()[method](`/t/blacker${path}`).set("Host", PLATFORM).set(h.as(email));
const worker = (path: string) =>
  h.http().post(`/internal/ai${path}`).set("Host", PLATFORM).set("Authorization", `Bearer ${TOKEN}`);
const room = (over: Record<string, unknown> = {}) => ({
  room: `Master bedroom ${RUN}`,
  roomType: "master_bedroom",
  style: "modern",
  chosen: { flooring: "oak laminate", walls: "one wall in teak panelling" },
  items: ["Wardrobe with sliding shutters", "Queen cot with storage"],
  notes: "calm, little on show",
  locale: "en",
  ...over,
});
const accept = (email: string) =>
  call("post", "/consents", email)
    .send({
      purpose: "ai_free_tier_data_use",
      decision: "granted",
      textVersion: CONSENT_TEXT_VERSIONS.ai_free_tier_data_use,
      locale: "en",
      providers: ["groq", "google-ai-studio"],
    })
    .expect(201);

beforeAll(async () => {
  h = await startApp({
    env: { AI_WORKER_TOKEN: TOKEN },
    configure: (b) => b.overrideProvider(JOB_QUEUE).useValue(queue),
  });
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(OTHER, "Oviya Other", "blacker", "designer");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  model = h.app.get<Allowlist>(AI_ALLOWLIST).providers.groq.models[0] ?? "";
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Words client ${RUN}` })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: `Words ${RUN}`, clientId: client.body.id })
    .expect(201);
  for (const email of [DESIGNER, OTHER, SITE])
    await call("post", `/projects/${String(project.body.id)}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
  designId = (
    await call("post", `/projects/${String(project.body.id)}/designs`, DESIGNER)
      .send({ name: "To be described" })
      .expect(201)
  ).body.id as string;
  await h.pool.query("DELETE FROM platform.quota_counters WHERE scope = 'ai' AND key = 'text.generate'");
  // Whatever an earlier run left waiting is taken, so that the next job handed out is this file's.
  for (;;) if ((await worker("/claim").expect(200)).body.job === null) break;
});

afterAll(async () => {
  await h.close();
});

describe("words for a room, suggested by AI", () => {
  let jobId = "";

  it("are not asked for until the person has accepted the notice, and never by someone who may not use AI", async () => {
    await call("post", `/designs/${designId}/words`, SITE).send(room()).expect(403);
    const refused = await call("post", `/designs/${designId}/words`, DESIGNER).send(room()).expect(202);
    expect(refused.body).toMatchObject({
      status: "final",
      finalPath: "feature_hidden",
      reason: "consent_declined",
      words: null,
    });
    expect(refused.body).not.toHaveProperty("result");
    expect(queued).toEqual([]);
  });

  it("go to the worker as plain words about the room, with nothing about money", async () => {
    await accept(DESIGNER);
    await call("post", `/designs/${designId}/words`, DESIGNER)
      .send(room({ price: "1,00,000" }))
      .expect(400);
    const asked = await call("post", `/designs/${designId}/words`, DESIGNER)
      .set("x-actor-country", "in")
      .send(room())
      .expect(202);
    jobId = asked.body.id as string;
    expect(asked.body).toMatchObject({ task: "text.generate", status: "waiting", words: null });
    expect(queued).toEqual([{ name: "ai-job", queue: "ai" }]);
    const handed = await worker("/claim").expect(200);
    expect(handed.body.job).toMatchObject({
      id: jobId,
      task: "text.generate",
      audience: "staff",
      promptVersion: "deck-wording.v1",
      input: {
        language: "English",
        room: `Master bedroom ${RUN}`,
        kind: "master bedroom",
        style: "modern",
        chosen: "flooring: oak laminate; walls: one wall in teak panelling",
        items: "Queen cot with storage; Wardrobe with sliding shutters",
        notes: "calm, little on show",
      },
      context: { actorCountry: "IN", consented: true },
    });
    expect(
      (await call("get", `/designs/${designId}/words/${jobId}`, DESIGNER).expect(200)).body,
    ).toMatchObject({
      status: "running",
      words: null,
    });
  });

  it("come back tidied, to the person who asked only", async () => {
    await worker(`/jobs/${jobId}/finish`)
      .send({
        tenantId: (await h.pool.query("SELECT id FROM platform.tenants WHERE slug = 'blacker'")).rows[0].id,
        outcome: "ok",
        result: { text: '"A calm bedroom in oak and teak.\n\nStorage keeps it clear."' },
        provider: "groq",
        model,
        calls: [
          { provider: "groq", model, outcome: "ok", inputTokens: 200, outputTokens: 40, latencyMs: 700 },
        ],
      })
      .expect(200);
    const seen = await call("get", `/designs/${designId}/words/${jobId}`, DESIGNER).expect(200);
    expect(seen.body).toMatchObject({
      status: "done",
      outcome: "ok",
      words: "A calm bedroom in oak and teak. Storage keeps it clear.",
    });
    // Not the raw answer, and not which model gave it.
    expect(seen.body).not.toHaveProperty("result");
    expect(seen.body).not.toHaveProperty("model");
    await accept(OTHER);
    await call("get", `/designs/${designId}/words/${jobId}`, OTHER).expect(404);
    // The same room described the same way again: the same words at once, without a call.
    queued.length = 0;
    const again = await call("post", `/designs/${designId}/words`, OTHER)
      .send(room({ items: ["Queen cot with storage", "Wardrobe with sliding shutters"] }))
      .expect(202);
    expect(again.body).toMatchObject({
      status: "done",
      outcome: "cached",
      words: "A calm bedroom in oak and teak. Storage keeps it clear.",
    });
    expect(queued).toEqual([]);
    // In another language it is another question.
    const tamil = await call("post", `/designs/${designId}/words`, OTHER)
      .send(room({ locale: "ta" }))
      .expect(202);
    expect(tamil.body.status).toBe("waiting");
  });

  it("are only for a design that is still being worked on", async () => {
    // In review (set here directly: a design without rooms cannot be sent for review through the API).
    await h.pool.query("UPDATE app.designs SET status = 'in_review' WHERE id = $1", [designId]);
    await call("post", `/designs/${designId}/words`, DESIGNER).send(room()).expect(409);
    await call("post", "/designs/00000000-0000-4000-8000-000000000000/words", DESIGNER)
      .send(room())
      .expect(404);
  });
});
