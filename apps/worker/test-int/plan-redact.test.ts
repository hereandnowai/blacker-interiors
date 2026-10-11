import { createHash, randomUUID } from "node:crypto";
import { coverPlanReading, createDb, createPlanReading, findPlanReadings, seed } from "@designos/db";
import { createMockOcr, createTesseractOcr } from "@designos/integrations-redact";
import { createMemoryStore } from "@designos/integrations-storage";
import pg from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NotCommittedYetError } from "../src/processors.js";
import { dispatch } from "../src/worker.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const store = createMemoryStore();
const ocr = createTesseractOcr(["eng"]);
let tenantId = "";
let planId = "";

/** A made-up plan: two rooms, and a title block with a person's details and the name of the project's client. */
const PLAN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="900">
<rect width="100%" height="100%" fill="white"/>
<rect x="60" y="60" width="800" height="560" fill="none" stroke="black" stroke-width="6"/>
<line x1="460" y1="60" x2="460" y2="620" stroke="black" stroke-width="6"/>
<g font-family="Helvetica, Arial, sans-serif" fill="black">
<text x="130" y="300" font-size="34">BED ROOM</text><text x="130" y="350" font-size="30">3048 x 3658</text>
<text x="540" y="300" font-size="34">KITCHEN</text><text x="540" y="350" font-size="30">2591 x 3048</text>
<text x="920" y="120" font-size="30">FLAT NO. 213/4</text>
<text x="920" y="170" font-size="28">3 Bed + 3 Toi  1450 sq.ft</text>
<text x="920" y="260" font-size="28">VASANTHA RESIDENCE</text>
<text x="920" y="310" font-size="28">Ph: 98765 43210</text>
<text x="920" y="360" font-size="26">vasantha@example.com</text>
</g></svg>`;
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** A reading that waits for the worker, with its picture in the store, as the API leaves them. */
async function waiting(
  picture: Uint8Array,
  o: { crop?: null | { left: number; top: number; width: number; height: number } } = {},
) {
  const key = `tenants/${tenantId}/floor_plan_source/${planId}/${randomUUID()}.png`;
  await store.put(key, picture, "image/png");
  return db.withTenant(tenantId, (tx) =>
    createPlanReading(tx, {
      tenantId,
      userId: null,
      floorPlanId: planId,
      audience: "staff",
      sourceKey: key,
      sourceType: "image/png",
      sourceSha256: sha256(picture),
      crop: o.crop ?? null,
    }),
  );
}
const run = (readingId: string, o: { reader?: typeof ocr | null; lastAttempt?: boolean } = {}) =>
  dispatch(
    { db, storage: store, ocr: o.reader === undefined ? ocr : o.reader },
    "plan-redact",
    { tenantId, readingId },
    { lastAttempt: o.lastAttempt ?? true },
  );
const one = async (id: string) => (await db.withTenant(tenantId, (tx) => findPlanReadings(tx, { id })))[0];
const words = async (key: string): Promise<string> => {
  const file = await store.get(key);
  if (!file) throw new Error(`nothing stored at ${key}`);
  return (await ocr.read(file.body)).lines.flatMap((l) => l.words.map((w) => w.text)).join(" ");
};
let plan: Buffer;

beforeAll(async () => {
  await seed(urls.platform);
  tenantId = (await pool.query("SELECT id FROM platform.tenants WHERE slug = 'blacker'")).rows[0]
    .id as string;
  const client = (
    await pool.query(
      "INSERT INTO app.clients(tenant_id,kind,name) VALUES ($1,'individual','Vasantha Kumari') RETURNING id",
      [tenantId],
    )
  ).rows[0].id as string;
  const project = (
    await pool.query(
      "INSERT INTO app.projects(tenant_id,client_id,name) VALUES ($1,$2,'Plan to cover') RETURNING id",
      [tenantId, client],
    )
  ).rows[0].id as string;
  planId = (
    await pool.query(
      "INSERT INTO app.floor_plans(tenant_id,project_id,name,source_kind,schema_version,data) VALUES ($1,$2,'Plan','image',1,'{}'::jsonb) RETURNING id",
      [tenantId, project],
    )
  ).rows[0].id as string;
  plan = await sharp(Buffer.from(PLAN_SVG)).png().toBuffer();
});

afterAll(async () => {
  await ocr.close();
  await db.close();
  await pool.end();
});

describe("covering what is personal on a plan's picture", () => {
  it("covers the phone, the e-mail and the client's name it was told of, and leaves the plan's own text (PRD 12.4)", async () => {
    const reading = await waiting(plan);
    expect(await run(reading.id)).toEqual({ status: "ready", boxes: 3 });
    const row = await one(reading.id);
    expect(row).toMatchObject({ status: "ready", width: 1400, height: 900, reviewWhy: null });
    expect(row?.found.map((b) => b.kind).sort()).toEqual(["email", "name", "phone"]);
    expect(row?.boxes).toEqual(row?.found);
    expect(row?.confidence).toBeGreaterThan(80);

    // The covered copy, read again: nothing personal can be read from it, and the plan still can.
    const covered = await store.get(row?.coveredKey ?? "");
    expect(row?.coveredSha256).toBe(sha256(covered?.body ?? new Uint8Array()));
    const text = await words(row?.coveredKey ?? "");
    for (const gone of ["VASANTHA", "98765", "43210", "example.com"]) expect(text).not.toContain(gone);
    for (const kept of ["213/4", "BED", "ROOM", "KITCHEN", "3048", "2591", "1450"])
      expect(text).toContain(kept);
    // The picture as it was worked on is kept beside it, for the person who checks; the name is still on that one.
    expect(await words(row?.preparedKey ?? "")).toContain("VASANTHA");
    // Run again (a job delivered twice): nothing changes.
    expect(await run(reading.id)).toEqual({ status: "skipped" });
  }, 60_000);

  it("works on the part the person kept only", async () => {
    const reading = await waiting(plan, { crop: { left: 0, top: 0, width: 0.62, height: 1 } });
    expect(await run(reading.id)).toEqual({ status: "ready", boxes: 0 });
    expect(await one(reading.id)).toMatchObject({ width: 868, height: 900, found: [] });
  }, 60_000);

  it("waits for a person when the reading cannot be trusted, and then covers exactly what that person says", async () => {
    const blank = await sharp({ create: { width: 800, height: 600, channels: 3, background: "white" } })
      .png()
      .toBuffer();
    const reading = await waiting(blank);
    expect(await run(reading.id)).toEqual({ status: "review", boxes: 0 });
    const asked = await one(reading.id);
    expect(asked).toMatchObject({ status: "review", reviewWhy: "little_text", coveredKey: null });
    // Nothing that could leave was made.
    expect(store.keys().filter((k) => k.includes(reading.id) && k.endsWith("covered.png"))).toEqual([]);

    const box = { kind: "by_hand" as const, box: { x0: 100, y0: 100, x1: 300, y1: 200 } };
    await db.withTenant(tenantId, (tx) =>
      coverPlanReading(tx, { id: reading.id, boxes: [box], userId: null }),
    );
    // No text is read the second time: the stand-in reader would say so if it were asked.
    const never = createMockOcr();
    never.read = () => Promise.reject(new Error("the picture must not be read again"));
    expect(await run(reading.id, { reader: never })).toEqual({ status: "ready", boxes: 1 });
    const row = await one(reading.id);
    expect(row).toMatchObject({ status: "ready", boxes: [box] });
    const covered = await store.get(row?.coveredKey ?? "");
    const at = async (x: number, y: number) => [
      ...(
        await sharp(covered?.body).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer()
      ).subarray(0, 3),
    ];
    expect(await at(200, 150)).toEqual([143, 143, 143]);
    expect(await at(500, 400)).toEqual([255, 255, 255]);
  }, 60_000);

  it("gives up, with the reason, on what is not a picture or not the bytes that were recorded", async () => {
    const text = await waiting(new TextEncoder().encode("not a picture at all"));
    expect(await run(text.id)).toEqual({ status: "failed" });
    expect(await one(text.id)).toMatchObject({ status: "failed", reason: "not_a_picture" });

    const swapped = await waiting(plan);
    await store.put(swapped.sourceKey, new TextEncoder().encode("something else"), "image/png");
    expect(await run(swapped.id)).toEqual({ status: "failed" });
    expect(await one(swapped.id)).toMatchObject({ status: "failed", reason: "picture_missing" });

    // A worker without the reader covers nothing, and says so.
    const off = await waiting(plan);
    expect(await run(off.id, { reader: null })).toEqual({ status: "failed" });
    expect(await one(off.id)).toMatchObject({ status: "failed", reason: "covering_off" });
  }, 60_000);

  it("looks again for a reading that is not there yet, and lets go on the last attempt", async () => {
    const missing = randomUUID();
    await expect(run(missing, { lastAttempt: false })).rejects.toBeInstanceOf(NotCommittedYetError);
    expect(await run(missing)).toEqual({ status: "skipped" });
  });
});
