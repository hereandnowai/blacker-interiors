import { createHash } from "node:crypto";
import { solvePowChallenge, type PowChallenge } from "@designos/auth";
import { DEFAULT_INTAKE, planReadingKey, type Allowlist } from "@designos/config";
import { finishDocument, savePlanFinding, type Db } from "@designos/db";
import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import type { RateLimiter } from "../src/public/rate-limiter.js";
import { AI_ALLOWLIST, DB, JOB_QUEUE, RATE_LIMITER, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
let db: Db;
let tenantId = "";
let model = "";
const TOKEN = "made-up-worker-token-".repeat(3);
const RUN = String(Date.now()).slice(-6);
const ADMIN = "admin@blacker.example";
const DESIGNER = `intake-designer-${RUN}@blacker.example`;
const SELLER = `intake-seller-${RUN}@blacker.example`;
const ACCOUNTS = `intake-accounts-${RUN}@blacker.example`;
const store = createMemoryStore();
/** The visit of the first story, for the stories that follow from it. */
let visitId = "";
const counts = new Map<string, number>();
const seen = new Set<string>();
const limiter: RateLimiter = {
  hit: (key, limit) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return Promise.resolve((counts.get(key) ?? 0) <= limit);
  },
  once: (key) => {
    if (seen.has(key)) return Promise.resolve(false);
    seen.add(key);
    return Promise.resolve(true);
  },
};
const queued: { name: string; data: Record<string, unknown>; queue: string | undefined }[] = [];
const queue: JobQueue = {
  enqueue: (name, data, to) => {
    queued.push({ name, data, queue: to });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const png = (tag: string) =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`${RUN}${tag}`)]);
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const staff = (method: "get" | "put", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const visitor = (
  method: "get" | "post" | "put",
  path: string,
  o: { ip?: string; token?: string; tenant?: string } = {},
) => {
  const req = h
    .http()
    [method](`/t/${o.tenant ?? "blacker"}/public${path}`)
    .set("Host", PLATFORM)
    .set("x-client-ip", o.ip ?? "203.0.113.20")
    .set("x-actor-country", "in");
  return o.token ? req.set("x-intake-token", o.token) : req;
};
const worker = (method: "get" | "post", path: string) =>
  h.http()[method](`/internal/ai${path}`).set("Host", PLATFORM).set("Authorization", `Bearer ${TOKEN}`);
const solved = async (ip = "203.0.113.20"): Promise<string> =>
  solvePowChallenge((await visitor("get", "/intake-challenge", { ip }).expect(200)).body as PowChallenge);
const RATES = { bedroom: "1500", kitchen: "2400.50", living: "1200" };
const ON = { ...DEFAULT_INTAKE, enabled: true, rates: { essential: RATES, standard: RATES, premium: RATES } };
/** Starts a visit and gives back its id and secret. */
async function start(consent: "granted" | "declined", ip?: string): Promise<{ id: string; token: string }> {
  // The proof first, then the request: a request is bound to the server when it is made.
  const captcha = await solved(ip);
  const res = await visitor("post", "/intakes", ip ? { ip } : {})
    .send({ captcha, consent, locale: "en" })
    .expect(201);
  return res.body as { id: string; token: string };
}
/** What the worker does with the visit's waiting reading, here by hand. */
async function cover(readingId: string, covered: Buffer | null): Promise<void> {
  const preparedKey = planReadingKey(tenantId, readingId, "prepared");
  const coveredKey = planReadingKey(tenantId, readingId, "covered");
  await store.put(preparedKey, png("prepared"), "image/png");
  if (covered) await store.put(coveredKey, covered, "image/png");
  await db.withTenant(tenantId, (tx) =>
    savePlanFinding(tx, {
      id: readingId,
      width: 1400,
      height: 900,
      preparedKey,
      found: [],
      confidence: covered ? 93 : 40,
      ...(covered
        ? { covered: { key: coveredKey, sha256: sha256(covered) } }
        : { reviewWhy: "low_confidence" as const }),
    }),
  );
}
const readingOf = async (intakeId: string): Promise<string> =>
  (await h.pool.query("SELECT reading_id FROM app.plan_intakes WHERE id = $1", [intakeId])).rows[0]
    .reading_id as string;
const ROOMS = [
  { name: "Bed room", type: "bedroom", width: `10'0"`, length: `12'0"` },
  { name: "Kitchen", type: "kitchen", width: `9'0"`, length: `10'0"` },
  { name: "Toilet", type: "toilet", width: `5'0"`, length: `8'0"` },
];
const WHO = {
  style: "indian_contemporary",
  budgetTier: "standard",
  name: `Lakshmi ${RUN}`,
  phone: "98765 43210",
};

beforeAll(async () => {
  h = await startApp({
    env: { AI_WORKER_TOKEN: TOKEN },
    configure: (b) =>
      b
        .overrideProvider(STORAGE)
        .useValue(store)
        .overrideProvider(JOB_QUEUE)
        .useValue(queue)
        .overrideProvider(RATE_LIMITER)
        .useValue(limiter),
  });
  db = h.app.get<Db>(DB);
  tenantId = (await h.pool.query("SELECT id FROM platform.tenants WHERE slug = 'blacker'")).rows[0]
    .id as string;
  model = h.app.get<Allowlist>(AI_ALLOWLIST).providers.groq.models[1] ?? "";
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(SELLER, "Selvi Seller", "blacker", "sales_executive");
  await h.addUser(ACCOUNTS, "Anu Accounts", "blacker", "accounts");
  await staff("put", "/intake-settings", ADMIN).send(DEFAULT_INTAKE).expect(200);
  await h.pool.query("DELETE FROM platform.quota_counters WHERE scope = 'ai' AND key = 'floorplan.read'");
  for (;;) if ((await worker("post", "/claim").expect(200)).body.job === null) break;
});

afterAll(async () => {
  await staff("put", "/intake-settings", ADMIN).send(DEFAULT_INTAKE);
  await h.close();
});

describe("the settings of the public plan page", () => {
  it("is off, and does not exist for a visitor, until the workspace sets its rates and switches it on", async () => {
    const before = await staff("get", "/intake-settings", ADMIN).expect(200);
    expect(before.body).toMatchObject({ settings: DEFAULT_INTAKE, currency: "INR", areaUnit: "sqft" });
    expect(before.body.roomTypes).toContain("master_bedroom");
    await visitor("get", "/intake-form").expect(404);
    await visitor("get", "/intake-challenge").expect(404);
    await visitor("post", "/intakes").send({ captcha: "x", consent: "granted", locale: "en" }).expect(404);

    await staff("put", "/intake-settings", DESIGNER).send(ON).expect(403);
    await staff("put", "/intake-settings", ADMIN)
      .send({ ...DEFAULT_INTAKE, enabled: true })
      .expect(400);
    const odd = { ...ON, rates: { ...ON.rates, standard: { ...RATES, garage: "900" } } };
    expect((await staff("put", "/intake-settings", ADMIN).send(odd).expect(400)).body.error.details).toEqual([
      { path: "rates", unknown: ["garage"] },
    ]);
    expect((await staff("put", "/intake-settings", ADMIN).send(ON).expect(200)).body.settings).toEqual(ON);
    // Another workspace's page is its own business.
    await visitor("get", "/intake-form", { tenant: "test-interiors" }).expect(404);
  });

  it("tells the page what it needs to draw itself", async () => {
    const form = await visitor("get", "/intake-form").expect(200);
    expect(form.body).toMatchObject({
      workspace: "Blacker Interiors",
      ai: true,
      tiers: ["essential", "standard", "premium"],
      lengthUnit: "ft",
      areaUnit: "sqft",
      currency: "INR",
    });
    expect(form.body.styles).toHaveLength(9);
    expect(form.body.styles[0]).toMatchObject({ key: "modern" });
    // Nothing about the rates is told to a visitor.
    expect(JSON.stringify(form.body)).not.toContain("1500");
  });
});

describe("a visitor sends a plan and gets an indicative deck", () => {
  let id = "";
  let token = "";
  afterAll(() => {
    visitId = id;
  });
  let readingId = "";
  const covered = png("covered");

  it("starts with a proof that a person is there, and an answer to the notice that is kept", async () => {
    await visitor("post", "/intakes")
      .send({ captcha: "bm90IGEgc29sdXRpb24=", consent: "granted", locale: "en" })
      .expect(400);
    // A robot that fills in the hidden field gets an answer that leads nowhere.
    const trap = await visitor("post", "/intakes")
      .send({ captcha: "x", consent: "granted", locale: "en", website: "http://spam.example" })
      .expect(201);
    expect(trap.body).toEqual({ id: null, token: null });
    ({ id, token } = await start("granted"));
    expect(token.length).toBeGreaterThanOrEqual(30);
    const consent = await h.pool.query(
      "SELECT subject_kind, purpose, decision, providers FROM app.consents WHERE subject_ref = $1",
      [`intake:${id}`],
    );
    expect(consent.rows).toEqual([
      { subject_kind: "visitor", purpose: "ai_free_tier_data_use", decision: "granted", providers: ["groq"] },
    ]);
    // Only the hash of the secret is kept.
    const kept = await h.pool.query("SELECT token_hash, actor_country FROM app.plan_intakes WHERE id = $1", [
      id,
    ]);
    expect(kept.rows[0]).toEqual({
      token_hash: createHash("sha256").update(token).digest("hex"),
      actor_country: "IN",
    });
    expect((await visitor("get", `/intakes/${id}`, { token }).expect(200)).body).toEqual({
      id,
      step: "plan",
      ai: true,
      byHand: null,
      rooms: null,
      budget: null,
      deck: null,
    });
    // Without the secret, or with another, the visit does not exist.
    await visitor("get", `/intakes/${id}`).expect(404);
    await visitor("get", `/intakes/${id}`, { token: "x".repeat(32) }).expect(404);
  });

  it("has their plan covered on our own server before anything is read", async () => {
    queued.length = 0;
    const send = (body: Buffer, type: string, crop?: string) => {
      const req = visitor("post", `/intakes/${id}/picture`, { token }).set("Content-Type", type);
      return (crop ? req.set("x-crop", crop) : req).send(body);
    };
    await send(Buffer.from("%PDF-1.7 not a picture"), "application/pdf").expect(400);
    await send(png("plan"), "image/png", '{"left":0.5,"top":0,"width":0.9,"height":1}').expect(400);
    const sent = await send(png("plan"), "image/png", '{"left":0,"top":0,"width":0.7,"height":1}').expect(
      202,
    );
    expect(sent.body).toMatchObject({ step: "preparing", rooms: null });
    readingId = await readingOf(id);
    expect(queued).toEqual([{ name: "plan-redact", data: { tenantId, readingId }, queue: undefined }]);
    const reading = await h.pool.query(
      "SELECT audience, crop, floor_plan_id, source_key FROM app.plan_readings WHERE id = $1",
      [readingId],
    );
    expect(reading.rows[0]).toMatchObject({
      audience: "visitor",
      crop: { left: 0, top: 0, width: 0.7, height: 1 },
      floor_plan_id: null,
      source_key: `tenants/${tenantId}/plan_intakes/${id}/upload.png`,
    });
    // Not yet covered: it cannot be read.
    await visitor("post", `/intakes/${id}/read`, { token }).send().expect(409);
    await cover(readingId, covered);
    expect((await visitor("get", `/intakes/${id}`, { token }).expect(200)).body.step).toBe("ready");
  });

  it("is read by AI as a visitor's plan, from the covered copy, and comes back as rooms to check", async () => {
    queued.length = 0;
    const asked = await visitor("post", `/intakes/${id}/read`, { token }).send().expect(202);
    expect(asked.body.step).toBe("reading");
    expect(queued).toEqual([expect.objectContaining({ name: "ai-job", queue: "ai" })]);
    const job = (await worker("post", "/claim").expect(200)).body.job as Record<string, unknown>;
    // A visitor: the router keeps Google AI Studio out whatever the workspace's policy is.
    expect(job).toMatchObject({
      task: "floorplan.read",
      audience: "visitor",
      context: { consented: true, actorCountry: "IN", aiEnabled: true },
    });
    const picture = await worker("get", `/jobs/${String(job.id)}/picture?tenantId=${tenantId}`).expect(200);
    expect(Buffer.from(picture.body as Buffer).equals(covered)).toBe(true);
    await worker("post", `/jobs/${String(job.id)}/finish`)
      .send({
        tenantId,
        outcome: "ok",
        result: {
          rooms: [
            { name: "BED ROOM", type: "bedroom", width: `10'0"`, length: `12'0"`, sure: true },
            { name: "KITCHEN", type: "kitchen", width: `9'0"`, length: "ten", sure: true },
            { name: "TOILET", type: "toilet", sure: false },
          ],
          unit: "ft",
        },
        provider: "groq",
        model,
      })
      .expect(200);
    const read = await visitor("get", `/intakes/${id}`, { token }).expect(200);
    expect(read.body).toMatchObject({
      step: "rooms",
      byHand: null,
      rooms: {
        rows: [
          { name: "BED ROOM", type: "bedroom", width: `10'0"`, length: `12'0"` },
          { name: "KITCHEN", type: "kitchen", width: `9'0"`, length: "ten" },
          { name: "TOILET", type: "toilet", width: "", length: "" },
        ],
        unsure: [1, 2],
        from: null,
      },
    });
  });

  it("takes the rooms only as the visitor settled them, with what cannot be read named line by line", async () => {
    const put = (rooms: unknown[]) => visitor("put", `/intakes/${id}/rooms`, { token }).send({ rooms });
    const bad = await put([ROOMS[0], { ...ROOMS[1], length: "ten" }]).expect(400);
    expect(bad.body.error).toMatchObject({
      code: "room_list_invalid",
      details: [{ index: 1, field: "length", code: "not_a_length" }],
    });
    const settled = await put(ROOMS).expect(200);
    expect(settled.body).toMatchObject({ step: "details", rooms: { rows: ROOMS, unsure: [], from: "ai" } });
  });

  it("ends with a lead in the pipeline and a deck whose budget is a range from the firm's own rates", async () => {
    queued.length = 0;
    const finish = (over: Record<string, unknown> = {}) =>
      visitor("post", `/intakes/${id}/finish`, { token }).send({ ...WHO, ...over });
    await finish({ phone: "12" }).expect(400);
    await finish({ style: "baroque" }).expect(400);
    const done = await finish({ city: "Chennai", marketingConsent: true }).expect(200);
    // Bed room 120 sq.ft x 1,500: 1,62,000 to 2,07,000. Kitchen 90 x 2,400.50: 1,94,000 to 2,49,000. The toilet
    // has no rate: it is "after a site visit", not nothing.
    expect(done.body).toMatchObject({
      step: "done",
      budget: { currency: "INR", total: { from: 35_600_000, to: 45_600_000 } },
      deck: { status: "pending" },
    });
    const lead = await h.pool.query(
      "SELECT l.id, l.source, l.phone, l.city, l.notes FROM app.leads l JOIN app.plan_intakes i ON i.lead_id = l.id WHERE i.id = $1",
      [id],
    );
    expect(lead.rows[0]).toMatchObject({
      source: "self_serve",
      phone: "+919876543210",
      city: "Chennai",
      notes: "Plan page: 3 rooms, 250.00 sqft; style indian contemporary; budget standard.",
    });
    const marketing = await h.pool.query(
      "SELECT purpose, decision FROM app.consents WHERE subject_ref = $1",
      [`lead:${String(lead.rows[0].id)}`],
    );
    expect(marketing.rows).toEqual([{ purpose: "marketing_email", decision: "granted" }]);

    // What the printer was handed: ranges only, the rooms as settled, and that they were read and confirmed.
    const document = await h.pool.query(
      "SELECT d.id, d.kind, d.status, d.input FROM app.documents d JOIN app.plan_intakes i ON i.document_id = d.id WHERE i.id = $1",
      [id],
    );
    expect(document.rows[0]).toMatchObject({ kind: "indicative_deck", status: "pending" });
    const input = (document.rows[0].input as { document: Record<string, unknown> }).document;
    expect(input).toMatchObject({
      locale: "en",
      name: WHO.name,
      style: "indian_contemporary",
      budgetTier: "standard",
      currency: "INR",
      areaUnit: "sqft",
      roomsFrom: "ai",
      totalArea: "250.00",
      total: { from: 35_600_000, to: 45_600_000 },
      rooms: [
        {
          name: "Bed room",
          type: "bedroom",
          size: `10'0" x 12'0"`,
          area: "120.00",
          range: { from: 16_200_000, to: 20_700_000 },
        },
        {
          name: "Kitchen",
          type: "kitchen",
          size: `9'0" x 10'0"`,
          area: "90.00",
          range: { from: 19_400_000, to: 24_900_000 },
        },
        { name: "Toilet", type: "toilet", size: `5'0" x 8'0"`, area: "40.00", range: null },
      ],
    });
    expect((input.letterhead as { name: string }).name).toBe("Blacker Interiors");
    expect(queued).toEqual([
      { name: "document-pdf", data: { tenantId, documentId: document.rows[0].id }, queue: undefined },
    ]);

    // Not printed yet; then the printer has done its work, and the visitor gets their copy.
    await visitor("get", `/intakes/${id}/deck`, { token }).expect(409);
    const pdf = Buffer.from(`%PDF-1.7 indicative ${RUN}`);
    const key = `tenants/${tenantId}/documents/${String(document.rows[0].id)}.pdf`;
    await store.put(key, pdf, "application/pdf");
    await db.withTenant(tenantId, (tx) =>
      finishDocument(tx, {
        id: document.rows[0].id as string,
        objectKey: key,
        sha256: sha256(pdf),
        bytes: pdf.length,
        pages: 2,
      }),
    );
    expect((await visitor("get", `/intakes/${id}`, { token }).expect(200)).body.deck).toEqual({
      status: "ready",
    });
    const file = await visitor("get", `/intakes/${id}/deck`, { token }).expect(200);
    expect(file.headers["content-type"]).toBe("application/pdf");
    expect(Buffer.from(file.body as Buffer).equals(pdf)).toBe(true);
    await visitor("get", `/intakes/${id}/deck`).expect(404);

    // Finished is finished: said again, nothing new is made, and the rooms and the plan do not change any more.
    expect((await finish({ name: "Someone else" }).expect(200)).body.step).toBe("done");
    expect(
      (await h.pool.query("SELECT count(*)::int AS n FROM app.leads WHERE name = 'Someone else'")).rows[0].n,
    ).toBe(0);
    await visitor("put", `/intakes/${id}/rooms`, { token }).send({ rooms: ROOMS }).expect(409);
  });

  it("shows the person who calls back what the visitor sent: rooms, choices, the range, the proposal, the plan", async () => {
    const leadId = (await h.pool.query("SELECT lead_id FROM app.plan_intakes WHERE id = $1", [id])).rows[0]
      .lead_id as string;
    const seen = await staff("get", `/leads/${leadId}/plan-visit`, ADMIN).expect(200);
    expect(seen.body.visit).toMatchObject({
      id,
      locale: "en",
      style: "indian_contemporary",
      budgetTier: "standard",
      roomsFrom: "ai",
      currency: "INR",
      // Exactly what the visitor was shown, as it was kept: nothing is priced again.
      total: { from: 35_600_000, to: 45_600_000 },
      rooms: [
        { name: "Bed room", width: `10'0"`, length: `12'0"`, range: { from: 16_200_000, to: 20_700_000 } },
        { name: "Kitchen", type: "kitchen", range: { from: 19_400_000, to: 24_900_000 } },
        { name: "Toilet", range: null },
      ],
      proposal: "ready",
      picture: true,
      notRead: null,
    });
    const proposal = await staff("get", `/leads/${leadId}/plan-visit/proposal`, ADMIN).expect(200);
    expect(proposal.headers["content-type"]).toBe("application/pdf");
    expect(Buffer.from(proposal.body as Buffer).toString()).toBe(`%PDF-1.7 indicative ${RUN}`);
    // The plan as the visitor chose to send it, not the copy that was covered for AI.
    const picture = await staff("get", `/leads/${leadId}/plan-visit/picture`, ADMIN).expect(200);
    expect(picture.headers["content-type"]).toBe("image/png");
    expect(Buffer.from(picture.body as Buffer).equals(png("prepared"))).toBe(true);

    // Only for someone who may see the lead: not a role without leads, not a seller it does not belong to, and
    // not another workspace. A lead that did not come from the plan page has no visit.
    await staff("get", `/leads/${leadId}/plan-visit`, DESIGNER).expect(403);
    const userId = async (email: string): Promise<string> =>
      (await h.pool.query("SELECT id FROM platform.users WHERE email = $1", [email])).rows[0].id as string;
    const give = async (email: string): Promise<void> => {
      await h.pool.query("UPDATE app.leads SET owner_user_id = $2 WHERE id = $1", [
        leadId,
        await userId(email),
      ]);
    };
    await give(ADMIN);
    for (const path of ["", "/proposal", "/picture"])
      await staff("get", `/leads/${leadId}/plan-visit${path}`, SELLER).expect(404);
    await give(SELLER);
    expect((await staff("get", `/leads/${leadId}/plan-visit`, SELLER).expect(200)).body.visit.id).toBe(id);
    await staff("get", `/leads/${leadId}/plan-visit/picture`, SELLER).expect(200);
    await staff(
      "get",
      `/leads/${leadId}/plan-visit`,
      "admin@test-interiors.example",
      "test-interiors",
    ).expect(404);
    const typed = await h
      .http()
      .post("/t/blacker/leads")
      .set("Host", PLATFORM)
      .set(h.as(ADMIN))
      .send({ name: `Walk-in ${RUN}`, phone: "98765 11111" })
      .expect(201);
    const walkIn = typed.body.id as string;
    expect((await staff("get", `/leads/${walkIn}/plan-visit`, ADMIN).expect(200)).body).toEqual({
      visit: null,
    });
    await staff("get", `/leads/${walkIn}/plan-visit/proposal`, ADMIN).expect(404);
    await staff("get", `/leads/${walkIn}/plan-visit/picture`, ADMIN).expect(404);
  });
});

describe("the visitor becomes a client: their rooms start the project's floor plan", () => {
  const admin = (method: "get" | "post" | "put", path: string) =>
    h.http()[method](`/t/blacker${path}`).set("Host", PLATFORM).set(h.as(ADMIN));
  let projectId = "";

  it("offers the rooms they gave when a floor plan is added to their project", async () => {
    const leadId = (await h.pool.query("SELECT lead_id FROM app.plan_intakes WHERE id = $1", [visitId]))
      .rows[0].lead_id as string;
    const pipeline = (await admin("get", "/pipeline").expect(200)).body as {
      stages: { id: string; kind: string }[];
    };
    const won = pipeline.stages.find((stage) => stage.kind === "won");
    await admin("post", `/leads/${leadId}/move`).send({ stageId: won?.id }).expect(200);
    projectId = (
      await admin("post", `/leads/${leadId}/convert`)
        .send({ projectName: `Plan page flat ${RUN}` })
        .expect(200)
    ).body.projectId as string;
    const list = (await admin("get", `/projects/${projectId}/floor-plans`).expect(200)).body;
    expect(list.visit).toEqual({ rows: ROOMS, from: "ai", bareUnit: "ft", picture: true });
    // Someone who reads plans but may not write them is not shown them.
    expect(
      (await staff("get", `/projects/${projectId}/floor-plans`, ACCOUNTS).expect(200)).body.visit,
    ).toBeNull();
  });

  it("makes the plan from the list as a person corrected it, with the plan they sent as its picture", async () => {
    const rooms = [ROOMS[0], { ...ROOMS[1], width: "9" }, ROOMS[2]];
    const made = (
      await admin("post", `/projects/${projectId}/floor-plans`)
        .send({ name: "From the plan page", rooms, fromVisit: true })
        .expect(201)
    ).body as { id: string; picture: { fileName: string } | null };
    // A person saved it, so it is a draft of theirs: not "read by AI", and not verified.
    expect(made).toMatchObject({ status: "draft", sourceKind: "form", roomCount: 3, area: "250.00" });
    expect(made.picture).toMatchObject({ fileName: "plan-page.png" });
    const file = await admin("get", `/floor-plans/${made.id}/picture/file`).expect(200);
    expect(Buffer.from(file.body as Buffer).equals(png("prepared"))).toBe(true);
    // A copy: removing the plan's picture leaves the visit's own where it was.
    const copies = store.keys().filter((key) => key.includes(made.id));
    expect(copies).toHaveLength(1);
    expect(store.keys()).toContain(planReadingKey(tenantId, await readingOf(visitId), "prepared"));
  });

  it("is refused for a project whose client gave nothing on the plan page", async () => {
    const other = (
      await h.pool.query(
        "SELECT id FROM app.projects WHERE tenant_id = $1 AND source_lead_id IS DISTINCT FROM (SELECT lead_id FROM app.plan_intakes WHERE id = $2) LIMIT 1",
        [tenantId, visitId],
      )
    ).rows[0]?.id as string | undefined;
    if (!other) return;
    expect((await admin("get", `/projects/${other}/floor-plans`).expect(200)).body.visit).toBeNull();
    const refused = await admin("post", `/projects/${other}/floor-plans`)
      .send({ name: "Not theirs", rooms: ROOMS, fromVisit: true })
      .expect(409);
    expect(refused.body.error.code).toBe("no_visit");
  });
});

describe("a visitor types the rooms instead", () => {
  it("when they did not accept the notice: no plan is taken, and the deck says the rooms are theirs", async () => {
    const { id, token } = await start("declined", "203.0.113.21");
    expect((await visitor("get", `/intakes/${id}`, { token }).expect(200)).body).toMatchObject({
      step: "plan",
      ai: false,
    });
    const refused = await visitor("post", `/intakes/${id}/picture`, { token })
      .set("Content-Type", "image/png")
      .send(png("x"))
      .expect(409);
    expect(refused.body.error.code).toBe("plan_not_read");
    // Nothing of the picture was kept.
    expect(store.keys().filter((k) => k.includes(id))).toEqual([]);
    await visitor("post", `/intakes/${id}/finish`, { token }).send(WHO).expect(409);
    expect(
      (await visitor("put", `/intakes/${id}/rooms`, { token }).send({ rooms: ROOMS }).expect(200)).body,
    ).toMatchObject({
      step: "details",
      rooms: { from: "typed" },
    });
    await visitor("post", `/intakes/${id}/finish`, { token }).send(WHO).expect(200);
    const input = await h.pool.query(
      "SELECT d.input->'document'->>'roomsFrom' AS from FROM app.documents d JOIN app.plan_intakes i ON i.document_id = d.id WHERE i.id = $1",
      [id],
    );
    expect(input.rows[0].from).toBe("typed");
  });

  it("when the covering was unsure of itself: nothing is sent, and the page goes on by hand", async () => {
    const { id, token } = await start("granted", "203.0.113.22");
    await visitor("post", `/intakes/${id}/picture`, { token })
      .set("Content-Type", "image/png")
      .send(png("faint"))
      .expect(202);
    await cover(await readingOf(id), null);
    const state = await visitor("get", `/intakes/${id}`, { token }).expect(200);
    expect(state.body).toMatchObject({ step: "rooms", byHand: "needs_a_person", rooms: null });
    await visitor("post", `/intakes/${id}/read`, { token }).send().expect(409);
    expect(
      (await visitor("put", `/intakes/${id}/rooms`, { token }).send({ rooms: ROOMS }).expect(200)).body.rooms
        .from,
    ).toBe("typed");
    // Whoever calls back is told that the plan was sent but not read, and can look at it.
    await visitor("post", `/intakes/${id}/finish`, { token })
      .send({ ...WHO, name: `Faint ${RUN}`, phone: "98765 43222" })
      .expect(200);
    const leadId = (await h.pool.query("SELECT lead_id FROM app.plan_intakes WHERE id = $1", [id])).rows[0]
      .lead_id as string;
    expect((await staff("get", `/leads/${leadId}/plan-visit`, ADMIN).expect(200)).body.visit).toMatchObject({
      roomsFrom: "typed",
      notRead: "needs_a_person",
      picture: true,
      proposal: "pending",
    });
  });

  it("cannot be picked up after a week: an unfinished visit that old is as if it had never been", async () => {
    const { id, token } = await start("declined", "203.0.113.24");
    await visitor("get", `/intakes/${id}`, { token }).expect(200);
    await h.pool.query("UPDATE app.plan_intakes SET created_at = now() - interval '8 days' WHERE id = $1", [
      id,
    ]);
    await visitor("get", `/intakes/${id}`, { token }).expect(404);
    await visitor("put", `/intakes/${id}/rooms`, { token }).send({ rooms: ROOMS }).expect(404);
  });

  it("when one address has sent its plans for the day", async () => {
    const ip = "203.0.113.23";
    const { id, token } = await start("granted", ip);
    const send = () =>
      visitor("post", `/intakes/${id}/picture`, { token, ip })
        .set("Content-Type", "image/png")
        .send(png("again"));
    for (let n = 0; n < 5; n += 1) await send().expect(202);
    expect((await send().expect(429)).body.error.code).toBe("rate_limited");
    // A plan sent again takes the place of the one before: one reading, and no copies left of the others.
    const readings = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.plan_readings WHERE source_key LIKE $1",
      [`%${id}%`],
    );
    expect(readings.rows[0].n).toBe(1);
  });
});
