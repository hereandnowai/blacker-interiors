import { planReadingKey } from "@designos/config";
import { savePlanCover, savePlanFinding, type Db } from "@designos/db";
import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { DB, JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
let db: Db;
let tenantId = "";
const RUN = String(Date.now()).slice(-6);
const DESIGNER = `reading-designer-${RUN}@blacker.example`;
const SITE = `reading-site-${RUN}@blacker.example`;
const OUTSIDER = `reading-outsider-${RUN}@blacker.example`;
const MANAGER = `reading-manager-${RUN}@blacker.example`;
let planId = "";
let bareId = "";
const store = createMemoryStore();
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
/** The first bytes say what a file is. */
const png = (tag: string) =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`${RUN}${tag}`)]);
const PICTURE = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const OTHER_PICTURE = "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const call = (method: "get" | "post" | "put" | "delete", path: string, email: string) =>
  h.http()[method](`/t/blacker${path}`).set("Host", PLATFORM).set(h.as(email));
const upload = (id: string, pictureId: string, body: Buffer) =>
  call("post", `/floor-plans/${id}/picture/${pictureId}`, DESIGNER)
    .set("Content-Type", "image/png")
    .set("X-File-Name", encodeURIComponent("Plan.png"))
    .send(body)
    .expect(200);
const phone = { kind: "phone", box: { x0: 10, y0: 20, x1: 110, y1: 44 } };
const drawn = { kind: "by_hand", box: { x0: 200, y0: 20, x1: 300, y1: 60 } };
/** What the worker does with a waiting reading, here by hand: its two copies into the store, and the row. */
async function workerFinds(id: string, clear: boolean): Promise<void> {
  const preparedKey = planReadingKey(tenantId, id, "prepared");
  await store.put(preparedKey, png("prepared"), "image/png");
  const coveredKey = planReadingKey(tenantId, id, "covered");
  if (clear) await store.put(coveredKey, png("covered"), "image/png");
  await db.withTenant(tenantId, (tx) =>
    savePlanFinding(tx, {
      id,
      width: 1400,
      height: 900,
      preparedKey,
      found: [phone] as never,
      confidence: clear ? 93 : 61,
      ...(clear
        ? { covered: { key: coveredKey, sha256: "c".repeat(64) } }
        : { reviewWhy: "low_confidence" as const }),
    }),
  );
}
async function workerCovers(id: string): Promise<void> {
  const key = planReadingKey(tenantId, id, "covered");
  await store.put(key, png("covered-again"), "image/png");
  await db.withTenant(tenantId, (tx) => savePlanCover(tx, { id, key, sha256: "e".repeat(64) }));
}

beforeAll(async () => {
  h = await startApp({
    configure: (b) => b.overrideProvider(STORAGE).useValue(store).overrideProvider(JOB_QUEUE).useValue(queue),
  });
  db = h.app.get<Db>(DB);
  tenantId = (await h.pool.query("SELECT id FROM platform.tenants WHERE slug = 'blacker'")).rows[0]
    .id as string;
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "designer");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Reading client ${RUN}` })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: `Reading ${RUN}`, clientId: client.body.id })
    .expect(201);
  for (const email of [DESIGNER, SITE])
    await call("post", `/projects/${String(project.body.id)}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
  const plan = (name: string) =>
    call("post", `/projects/${String(project.body.id)}/floor-plans`, DESIGNER)
      .send({ name })
      .expect(201);
  planId = (await plan("With a picture")).body.id as string;
  bareId = (await plan("Without one")).body.id as string;
  await upload(planId, PICTURE, png("first"));
});

afterAll(async () => {
  await h.close();
});

describe("reading a plan's picture: covering what is personal first", () => {
  let readingId = "";

  it("starts on a plan that has a picture, for someone who may change plans, and wakes the worker", async () => {
    expect((await call("get", `/floor-plans/${planId}/reading`, SITE).expect(200)).body).toEqual({
      enabled: true,
      reading: null,
    });
    await call("post", `/floor-plans/${planId}/readings`, SITE).send({}).expect(403);
    await call("post", `/floor-plans/${planId}/readings`, OUTSIDER).send({}).expect(404);
    expect(
      (await call("post", `/floor-plans/${bareId}/readings`, DESIGNER).send({}).expect(409)).body.error.code,
    ).toBe("no_picture");
    await call("post", `/floor-plans/${planId}/readings`, DESIGNER)
      .send({ crop: { left: 0.5, top: 0, width: 0.9, height: 1 } })
      .expect(400);
    const started = await call("post", `/floor-plans/${planId}/readings`, DESIGNER)
      .send({ crop: { left: 0, top: 0, width: 0.6, height: 1 } })
      .expect(202);
    readingId = started.body.id as string;
    expect(started.body).toEqual({
      id: readingId,
      floorPlanId: planId,
      status: "waiting",
      width: null,
      height: null,
      crop: { left: 0, top: 0, width: 0.6, height: 1 },
      found: [],
      boxes: [],
      covered: {},
      confidence: null,
      reviewWhy: null,
      reviewed: false,
      reason: null,
      canCover: false,
      rooms: null,
    });
    expect(queued).toEqual([{ name: "plan-redact", data: { tenantId, readingId }, queue: undefined }]);
    // Nothing to look at yet.
    await call("get", `/plan-readings/${readingId}/picture`, DESIGNER).expect(404);
    await call("get", `/plan-readings/${readingId}/covered`, DESIGNER).expect(404);
  });

  it("waits for a person when the reading was unsure, shows the picture as it was worked on, and has no covered copy", async () => {
    await workerFinds(readingId, false);
    const seen = await call("get", `/floor-plans/${planId}/reading`, DESIGNER).expect(200);
    expect(seen.body.reading).toMatchObject({
      status: "review",
      width: 1400,
      height: 900,
      found: [phone],
      boxes: [phone],
      covered: { phone: 1 },
      confidence: 61,
      reviewWhy: "low_confidence",
      reviewed: false,
      canCover: true,
    });
    // Someone who only reads plans sees it, but cannot change it.
    expect(
      (await call("get", `/floor-plans/${planId}/reading`, SITE).expect(200)).body.reading.canCover,
    ).toBe(false);
    const picture = await call("get", `/plan-readings/${readingId}/picture`, SITE).expect(200);
    expect(picture.headers["content-type"]).toBe("image/png");
    expect(picture.headers["cache-control"]).toBe("private, no-store");
    expect(Buffer.from(picture.body as Buffer).equals(png("prepared"))).toBe(true);
    await call("get", `/plan-readings/${readingId}/covered`, DESIGNER).expect(404);
    await call("get", `/plan-readings/${readingId}/picture`, OUTSIDER).expect(404);
  });

  it("is covered with exactly what a person says, and the covered copy can then be looked at", async () => {
    queued.length = 0;
    await call("put", `/plan-readings/${readingId}/cover`, SITE).send({ boxes: [] }).expect(403);
    await call("put", `/plan-readings/${readingId}/cover`, DESIGNER)
      .send({ boxes: [{ kind: "phone", box: { x0: 10, y0: 20, x1: 10, y1: 44 } }] })
      .expect(400);
    const said = await call("put", `/plan-readings/${readingId}/cover`, DESIGNER)
      .send({ boxes: [phone, drawn] })
      .expect(200);
    expect(said.body).toMatchObject({
      status: "waiting",
      boxes: [phone, drawn],
      found: [phone],
      covered: { phone: 1, by_hand: 1 },
      reviewed: true,
      canCover: false,
    });
    expect(queued).toEqual([{ name: "plan-redact", data: { tenantId, readingId }, queue: undefined }]);
    // While the worker is at it, the boxes are not changed again.
    expect(
      (await call("put", `/plan-readings/${readingId}/cover`, DESIGNER).send({ boxes: [] }).expect(409)).body
        .error.code,
    ).toBe("reading_wrong_state");
    await workerCovers(readingId);
    const ready = await call("get", `/floor-plans/${planId}/reading`, DESIGNER).expect(200);
    expect(ready.body.reading).toMatchObject({ status: "ready", canCover: true, reviewed: true });
    const covered = await call("get", `/plan-readings/${readingId}/covered`, DESIGNER).expect(200);
    expect(Buffer.from(covered.body as Buffer).equals(png("covered-again"))).toBe(true);
    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type = 'plan_reading' AND tenant_id = $1 AND created_at > now() - interval '1 minute' ORDER BY created_at",
      [tenantId],
    );
    expect(audit.rows.map((r) => r.action as string)).toEqual(
      expect.arrayContaining(["POST /floor-plans/:id/readings", "PUT /plan-readings/:id/cover"]),
    );
  });

  it("leaves nothing behind when the worker cannot be woken", async () => {
    queueDown = true;
    try {
      await call("post", `/floor-plans/${planId}/readings`, DESIGNER).send({}).expect(503);
    } finally {
      queueDown = false;
    }
    // The reading that was there is still the plan's reading, with its copies.
    expect((await call("get", `/floor-plans/${planId}/reading`, DESIGNER).expect(200)).body.reading.id).toBe(
      readingId,
    );
    expect(store.keys()).toContain(planReadingKey(tenantId, readingId, "covered"));
  });

  it("is replaced by a new reading, and goes with its copies when the picture or the plan goes", async () => {
    const again = await call("post", `/floor-plans/${planId}/readings`, DESIGNER).send({}).expect(202);
    const secondId = again.body.id as string;
    expect(secondId).not.toBe(readingId);
    expect(again.body.crop).toBeNull();
    // The first reading and both its copies are gone.
    await call("get", `/plan-readings/${readingId}/picture`, DESIGNER).expect(404);
    expect(store.keys().filter((k) => k.includes(readingId))).toEqual([]);

    // Straight to ready this time; then another picture takes the plan's place.
    await workerFinds(secondId, true);
    expect(
      (await call("get", `/floor-plans/${planId}/reading`, DESIGNER).expect(200)).body.reading,
    ).toMatchObject({
      status: "ready",
      reviewed: false,
      confidence: 93,
    });
    await upload(planId, OTHER_PICTURE, png("second"));
    expect(
      (await call("get", `/floor-plans/${planId}/reading`, DESIGNER).expect(200)).body.reading,
    ).toBeNull();
    expect(store.keys().filter((k) => k.includes(secondId))).toEqual([]);

    // A reading removed by hand; and one that goes with its plan.
    const third = (await call("post", `/floor-plans/${planId}/readings`, DESIGNER).send({}).expect(202)).body
      .id as string;
    await workerFinds(third, true);
    await call("delete", `/plan-readings/${third}`, SITE).expect(403);
    await call("delete", `/plan-readings/${third}`, DESIGNER).expect(204);
    expect(store.keys().filter((k) => k.includes(third))).toEqual([]);
    const fourth = (await call("post", `/floor-plans/${planId}/readings`, DESIGNER).send({}).expect(202)).body
      .id as string;
    await workerFinds(fourth, true);
    await call("delete", `/floor-plans/${planId}`, DESIGNER).expect(204);
    expect(store.keys().filter((k) => k.includes(fourth))).toEqual([]);
    await call("get", `/plan-readings/${fourth}/covered`, DESIGNER).expect(404);
  });
});
