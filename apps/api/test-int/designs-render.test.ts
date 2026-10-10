import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const DESIGNER = "render-designer@blacker.example";
const MANAGER = "render-manager@blacker.example";
const SITE = "render-site@blacker.example";
const RUN = String(Date.now()).slice(-6);
let designId = "";
let bareId = "";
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
const call = (method: "get" | "post" | "put", path: string, email: string) =>
  h.http()[method](`/t/blacker${path}`).set("Host", PLATFORM).set(h.as(email));
const camera = (x = 1) => ({ from: { x, y: 1, z: 1.5 }, to: { x: 2, y: 2, z: 1.1 }, fovDeg: 70 });

beforeAll(async () => {
  // The stand-in painter is "on", with a small allowance so that the end of it can be reached.
  h = await startApp({
    env: { RENDER_PROVIDER: "mock", RENDER_DRAFT_DAILY_CAP: "3", RENDER_FINAL_DAILY_CAP: "1" },
    configure: (b) => b.overrideProvider(JOB_QUEUE).useValue(queue),
  });
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Render client ${RUN}` })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: `Render ${RUN}`, clientId: client.body.id })
    .expect(201);
  const projectId = project.body.id as string;
  for (const email of [DESIGNER, SITE])
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
  const plan = await call("post", `/projects/${projectId}/floor-plans`, DESIGNER)
    .send({ name: "Flat", rooms: [{ name: "Bed room", type: "bedroom", width: `10'0"`, length: `12'0"` }] })
    .expect(201);
  designId = (
    await call("post", `/projects/${projectId}/designs`, DESIGNER)
      .send({ name: "To render", floorPlanId: plan.body.id })
      .expect(201)
  ).body.id as string;
  bareId = (
    await call("post", `/projects/${projectId}/designs`, DESIGNER).send({ name: "No plan" }).expect(201)
  ).body.id as string;
  // The workspace's counters for today start from nothing, whatever an earlier run left.
  await h.pool.query("DELETE FROM platform.quota_counters WHERE scope = 'render'");
});

afterAll(async () => {
  await h.close();
});

describe("photo-like renders of a design", () => {
  it("are asked for from a place to look from, recorded with the scene as it stands, and queued for the render worker", async () => {
    const before = await call("get", `/designs/${designId}/renders`, SITE).expect(200);
    expect(before.body).toEqual({ enabled: true, canRender: false, items: [] });
    expect((await call("get", `/designs/${designId}/renders`, DESIGNER).expect(200)).body.canRender).toBe(
      true,
    );
    const asked = await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Bed room", camera: camera() })
      .expect(202);
    expect(asked.body).toMatchObject({
      title: "Bed room",
      quality: "draft",
      status: "waiting",
      error: null,
      pictureId: null,
    });
    // On the render queue, which only a worker with Blender beside it takes from.
    expect(queued.at(-1)).toEqual({
      name: "design-render",
      data: { tenantId: expect.any(String) as unknown, renderId: asked.body.id as string },
      queue: "render",
    });
    const kept = await h.pool.query(
      "SELECT scene, camera, scene_hash, status FROM app.design_renders WHERE id = $1",
      [asked.body.id],
    );
    expect(kept.rows[0].scene).toMatchObject({ version: 1, height: 3 });
    expect(kept.rows[0].scene.floors).toHaveLength(1);
    expect(kept.rows[0].scene.walls.length).toBeGreaterThanOrEqual(4);
    expect(kept.rows[0].camera).toEqual(camera());
    expect(kept.rows[0].scene_hash).toMatch(/^[0-9a-f]{64}$/);
    const listed = await call("get", `/designs/${designId}/renders`, SITE).expect(200);
    expect(listed.body.items).toMatchObject([{ id: asked.body.id, status: "waiting" }]);
  });

  it("render the same scene, view and quality once", async () => {
    const n = queued.length;
    const first = (await call("get", `/designs/${designId}/renders`, DESIGNER).expect(200)).body.items[0];
    const again = await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Bed room again", camera: camera() })
      .expect(202);
    expect(again.body.id).toBe(first.id);
    expect(queued).toHaveLength(n);
    // Another view is another render; so is the same view in final quality.
    const other = await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Bed room, other side", camera: camera(3) })
      .expect(202);
    expect(other.body.id).not.toBe(first.id);
    const final = await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Bed room", camera: camera(), quality: "final" })
      .expect(202);
    expect(final.body).toMatchObject({ quality: "final", status: "waiting" });
    expect(queued).toHaveLength(n + 2);
  });

  it("stop at the workspace's allowance for the day, drafts and finals each by their own", async () => {
    // Two drafts are used; the third is the last of three.
    await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Third", camera: camera(4) })
      .expect(202);
    const over = await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Fourth", camera: camera(5) })
      .expect(429);
    expect(over.body.error.code).toBe("render_allowance");
    const overFinal = await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Second final", camera: camera(6), quality: "final" })
      .expect(429);
    expect(overFinal.body.error.code).toBe("render_allowance");
    // What was refused left nothing behind, and a view that is already there is still given without counting.
    expect((await call("get", `/designs/${designId}/renders`, DESIGNER).expect(200)).body.items).toHaveLength(
      4,
    );
    await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Third", camera: camera(4) })
      .expect(202);
  });

  it("are for a draft that stands on a plan, asked by someone who may change it, with a view that makes sense", async () => {
    await call("post", `/designs/${designId}/renders`, SITE)
      .send({ title: "x", camera: camera() })
      .expect(403);
    expect(
      (
        await call("post", `/designs/${bareId}/renders`, DESIGNER)
          .send({ title: "x", camera: camera() })
          .expect(404)
      ).body.error.code,
    ).toBe("not_found");
    expect((await call("get", `/designs/${bareId}/renders`, DESIGNER).expect(200)).body.canRender).toBe(
      false,
    );
    for (const wrong of [
      { title: "", camera: camera() },
      { title: "x", camera: { ...camera(), fovDeg: 170 } },
      { title: "x", camera: { from: { x: 1, y: 1 }, to: { x: 2, y: 2, z: 1 }, fovDeg: 70 } },
      { title: "x", camera: camera(), quality: "print" },
    ])
      await call("post", `/designs/${designId}/renders`, DESIGNER).send(wrong).expect(400);
    // In review nothing of a design changes, its pictures included.
    await h.pool.query("DELETE FROM platform.quota_counters WHERE scope = 'render'");
    await call("post", `/designs/${designId}/submit`, DESIGNER).expect(200);
    expect(
      (
        await call("post", `/designs/${designId}/renders`, DESIGNER)
          .send({ title: "Late", camera: camera(7) })
          .expect(409)
      ).body.error.code,
    ).toBe("design_wrong_state");
    expect((await call("get", `/designs/${designId}/renders`, DESIGNER).expect(200)).body.canRender).toBe(
      false,
    );
    await call("post", `/designs/${designId}/send-back`, MANAGER).send({ note: "Carry on." }).expect(200);
  });

  it("record nothing when the queue cannot take the job, so that it can be asked for again", async () => {
    await h.pool.query("DELETE FROM platform.quota_counters WHERE scope = 'render'");
    queueDown = true;
    const down = await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Lost", camera: camera(8) })
      .expect(503);
    expect(down.body.error.code).toBe("queue_unavailable");
    queueDown = false;
    const count = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.design_renders WHERE design_id = $1 AND title = 'Lost'",
      [designId],
    );
    expect(count.rows[0].n).toBe(0);
    await call("post", `/designs/${designId}/renders`, DESIGNER)
      .send({ title: "Lost", camera: camera(8) })
      .expect(202);
  });
});
