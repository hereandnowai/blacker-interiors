import { randomUUID } from "node:crypto";
import { createDb, seed } from "@designos/db";
import {
  createBlenderRenderer,
  createMockRenderer,
  RenderError,
  type RenderProvider,
} from "@designos/integrations-render";
import { createMemoryStore } from "@designos/integrations-storage";
import { addRoom, rectangle, sceneOf, wallsFromRooms, type FloorPlan } from "@designos/floorplan";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NotCommittedYetError } from "../src/processors.js";
import { dispatch } from "../src/worker.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const store = createMemoryStore();
let tenantId = "";
let projectId = "";
const made: string[] = [];

/** A bedroom with a wardrobe against its left wall: a real scene, as the API keeps it with a request. */
const scene = (() => {
  const blank: FloorPlan = {
    schemaVersion: 1,
    id: randomUUID(),
    units: "um",
    source: { kind: "manual" },
    scale: { status: "calibrated" },
    levels: [{ walls: [], rooms: [], openings: [], fixtures: [] }],
    verification: { status: "draft" },
  };
  const plan = wallsFromRooms(
    addRoom(blank, {
      name: "Bedroom",
      type: "bedroom",
      polygon: rectangle(150_000, 150_000, 3_600_000, 3_000_000),
    }).plan,
  );
  return sceneOf(plan, [
    {
      key: "1.1",
      roomId: plan.levels[0]?.rooms[0]?.id ?? "",
      wallId: "r1.3",
      fromCornerUm: 200_000,
      widthUm: 1_800_000,
      depthUm: 600_000,
      heightUm: 2_100_000,
      floorUm: null,
      kind: "wardrobe",
      finish: "#8a5a3c",
    },
  ]);
})();
const camera = scene.cameras.find((one) => one.kind === "corner") ?? {
  from: { x: 3, y: 2.5, z: 1.5 },
  to: { x: 1.9, y: 1.6, z: 1.1 },
  fovDeg: 75,
};

/** A design, and a render of it that waits for the worker, as the API leaves them. */
async function waiting(
  o: { status?: string; quality?: string; by?: string } = {},
): Promise<{ designId: string; renderId: string }> {
  const design = await pool.query(
    "INSERT INTO app.designs(tenant_id,project_id,name,status) VALUES ($1,$2,'To render',$3) RETURNING id",
    [tenantId, projectId, o.status ?? "draft"],
  );
  const designId = design.rows[0].id as string;
  made.push(designId);
  const render = await pool.query(
    `INSERT INTO app.design_renders(tenant_id,design_id,title,quality,scene,camera,scene_hash,created_by)
     VALUES ($1,$2,'Bedroom',$3,$4::jsonb,$5::jsonb,repeat('b',64),$6) RETURNING id`,
    [
      tenantId,
      designId,
      o.quality ?? "draft",
      JSON.stringify(scene),
      JSON.stringify({ from: camera.from, to: camera.to, fovDeg: camera.fovDeg }),
      o.by ?? null,
    ],
  );
  return { designId, renderId: render.rows[0].id as string };
}
const run = (renderId: string, render: RenderProvider | null, lastAttempt = true) =>
  dispatch({ db, storage: store, render }, "design-render", { tenantId, renderId }, { lastAttempt });
const row = async (renderId: string) =>
  (
    await pool.query("SELECT status, error, picture_id, seconds FROM app.design_renders WHERE id = $1", [
      renderId,
    ])
  ).rows[0] as { status: string; error: string | null; picture_id: string | null; seconds: number | null };
const pictures = async (designId: string) =>
  (
    await pool.query(
      `SELECT p.id, p.title, p.source, p.in_deck, a.file_name, a.content_type, a.object_key
         FROM app.design_pictures p JOIN app.attachments a ON a.id = p.id WHERE p.design_id = $1`,
      [designId],
    )
  ).rows as {
    id: string;
    title: string;
    source: string;
    in_deck: boolean;
    file_name: string;
    content_type: string;
    object_key: string;
  }[];

beforeAll(async () => {
  await seed(urls.platform);
  tenantId = (await pool.query("SELECT id FROM platform.tenants WHERE slug='blacker'")).rows[0].id as string;
  const client = await pool.query(
    "INSERT INTO app.clients(tenant_id,kind,name) VALUES ($1,'individual','Render worker client') RETURNING id",
    [tenantId],
  );
  projectId = (
    await pool.query(
      "INSERT INTO app.projects(tenant_id,client_id,name) VALUES ($1,$2,'Render worker project') RETURNING id",
      [tenantId, client.rows[0].id],
    )
  ).rows[0].id as string;
});

afterAll(async () => {
  await pool.query("DELETE FROM app.attachments WHERE entity_id = ANY($1::uuid[])", [made]);
  await pool.query("DELETE FROM app.designs WHERE id = ANY($1::uuid[])", [made]);
  await pool.query("DELETE FROM app.projects WHERE id = $1", [projectId]);
  await pool.end();
  await db.close();
});

describe("the render job", () => {
  it("hands the kept scene and view to the painter and keeps the picture with the design, marked as a render", async () => {
    const painter = createMockRenderer();
    const { designId, renderId } = await waiting();
    expect(await run(renderId, painter)).toMatchObject({ status: "rendered" });
    // A draft is 1280 by 960 at 32 samples; the scene and the view are the ones that were kept.
    expect(painter.jobs).toHaveLength(1);
    expect(painter.jobs[0]).toMatchObject({ width: 1280, height: 960, samples: 32 });
    expect(painter.jobs[0]?.camera).toEqual({ from: camera.from, to: camera.to, fovDeg: camera.fovDeg });
    expect((painter.jobs[0]?.scene as { modules: unknown[] }).modules).toHaveLength(1);
    const kept = await pictures(designId);
    expect(kept).toMatchObject([
      {
        title: "Bedroom",
        source: "render",
        in_deck: true,
        file_name: "Bedroom render.png",
        content_type: "image/png",
      },
    ]);
    expect(await store.get(kept[0]?.object_key ?? "")).not.toBeNull();
    expect(await row(renderId)).toMatchObject({ status: "done", error: null, picture_id: kept[0]?.id });
    // The job run again makes nothing more.
    expect(await run(renderId, painter)).toEqual({ status: "skipped" });
    expect(painter.jobs).toHaveLength(1);
    expect(await pictures(designId)).toHaveLength(1);
  });

  it("tells the person who asked that the picture is there, or that it could not be made, and nobody else", async () => {
    const asker = (await pool.query("SELECT id FROM platform.users WHERE email = 'admin@blacker.example'"))
      .rows[0].id as string;
    const told = async (designId: string) =>
      (
        await pool.query(
          "SELECT user_id, subject, project_id, detail FROM app.notifications WHERE kind = 'render_done' AND detail->>'designId' = $1",
          [designId],
        )
      ).rows as { user_id: string; subject: string; project_id: string; detail: Record<string, string> }[];
    const good = await waiting({ by: asker });
    await run(good.renderId, createMockRenderer());
    expect(await told(good.designId)).toEqual([
      {
        user_id: asker,
        subject: "Bedroom: To render",
        project_id: projectId,
        detail: { designId: good.designId, note: "done" },
      },
    ]);
    // Run again, the job tells nobody a second time.
    await run(good.renderId, createMockRenderer());
    expect(await told(good.designId)).toHaveLength(1);
    const bad = await waiting({ by: asker });
    await run(bad.renderId, { name: "blender", render: () => Promise.reject(new Error("no")) });
    expect((await told(bad.designId)).map((n) => n.detail.note)).toEqual(["failed"]);
    // A render that nobody is on record as asking for tells nobody.
    const nobody = await waiting();
    await run(nobody.renderId, createMockRenderer());
    expect(await told(nobody.designId)).toEqual([]);
  });

  it("makes a final render larger and more carefully", async () => {
    const painter = createMockRenderer();
    const { renderId } = await waiting({ quality: "final" });
    await run(renderId, painter);
    expect(painter.jobs[0]).toMatchObject({ width: 1920, height: 1440, samples: 128 });
  });

  it("writes on the request what went wrong, and does not try again", async () => {
    const slow: RenderProvider = {
      name: "blender",
      render: () => Promise.reject(new RenderError("timeout", "The render took longer than 600 s")),
    };
    const broken: RenderProvider = {
      name: "blender",
      render: () => Promise.reject(new Error("Blender ended with 1")),
    };
    const first = await waiting();
    expect(await run(first.renderId, slow, false)).toMatchObject({ status: "failed" });
    expect(await row(first.renderId)).toMatchObject({ status: "failed", error: "render_timeout" });
    const second = await waiting();
    expect(await run(second.renderId, broken)).toMatchObject({ status: "failed" });
    expect(await row(second.renderId)).toMatchObject({ status: "failed", error: "render_failed" });
    // A worker without a painter says so instead of leaving the request hanging.
    const third = await waiting();
    expect(await run(third.renderId, null)).toMatchObject({ status: "failed" });
    expect(await row(third.renderId)).toMatchObject({ status: "failed", error: "render_off" });
    for (const one of [first, second, third]) expect(await pictures(one.designId)).toEqual([]);
  });

  it("keeps no picture for a design that went to review meanwhile, and leaves nothing in the store", async () => {
    const before = store.keys().length;
    const { designId, renderId } = await waiting({ status: "in_review" });
    expect(await run(renderId, createMockRenderer())).toMatchObject({ status: "failed" });
    expect(await row(renderId)).toMatchObject({
      status: "failed",
      error: "design_moved_on",
      picture_id: null,
    });
    expect(await pictures(designId)).toEqual([]);
    expect(store.keys()).toHaveLength(before);
  });

  it("waits for a request that is not committed yet, and takes it that none is coming on the last try", async () => {
    const never = randomUUID();
    await expect(run(never, createMockRenderer(), false)).rejects.toBeInstanceOf(NotCommittedYetError);
    expect(await run(never, createMockRenderer(), true)).toEqual({ status: "skipped" });
  });

  // The real thing, where a Blender is named: BLENDER_BIN=/Applications/Blender.app/Contents/MacOS/Blender
  it.skipIf(!process.env.BLENDER_BIN)(
    "renders a furnished room with Blender itself: a real picture of the size asked for",
    async () => {
      const blender = createBlenderRenderer({ bin: process.env.BLENDER_BIN ?? "", threads: 4 });
      const { designId, renderId } = await waiting();
      const result = (await run(renderId, blender)) as { status: string; seconds: number };
      expect(result.status).toBe("rendered");
      const [picture] = await pictures(designId);
      const file = await store.get(picture?.object_key ?? "");
      const png = Buffer.from(file?.body ?? new Uint8Array());
      // A PNG says its size right after its signature: 1280 by 960.
      expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 960]);
      expect(png.length).toBeGreaterThan(50_000);
      expect((await row(renderId)).seconds).toBeGreaterThan(0);
      console.log(
        `rendered with Blender in ${String(Math.round(result.seconds))} s, ${String(png.length)} bytes`,
      );
    },
    300_000,
  );
});
