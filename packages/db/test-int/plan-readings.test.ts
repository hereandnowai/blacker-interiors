import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import {
  coverPlanReading,
  createPlanReading,
  deletePlanReadings,
  failPlanReading,
  findPlanReadings,
  finishPlanRead,
  planKnownNames,
  savePlanCover,
  savePlanFinding,
  startPlanRead,
} from "../src/plan-readings.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const A = randomUUID();
const B = randomUUID();
let planId = "";
const sha = (letter: string) => letter.repeat(64);
const phone = { kind: "phone" as const, box: { x0: 10, y0: 20, x1: 110, y1: 44 } };
const drawn = { kind: "by_hand" as const, box: { x0: 200, y0: 20, x1: 300, y1: 60 } };
const start = (tenantId = A, floorPlanId: string | null = planId) =>
  db.withTenant(tenantId, (tx) =>
    createPlanReading(tx, {
      tenantId,
      userId: null,
      floorPlanId,
      audience: "staff",
      sourceKey: `tenants/${tenantId}/floor_plan_source/p/x.png`,
      sourceType: "image/png",
      sourceSha256: sha("a"),
      crop: { left: 0, top: 0, width: 0.6, height: 1 },
    }),
  );
const one = async (id: string, tenantId = A) =>
  (await db.withTenant(tenantId, (tx) => findPlanReadings(tx, { id })))[0];
const found = (id: string, clear: boolean) =>
  db.withTenant(A, (tx) =>
    savePlanFinding(tx, {
      id,
      width: 840,
      height: 900,
      preparedKey: `tenants/${A}/plan_readings/${id}/prepared.png`,
      found: [phone],
      confidence: 91.4,
      ...(clear
        ? { covered: { key: `tenants/${A}/plan_readings/${id}/covered.png`, sha256: sha("c") } }
        : { reviewWhy: "low_confidence" as const }),
    }),
  );

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [A, `read-a-${tag}`],
    [B, `read-b-${tag}`],
  ] as const)
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  const client = (
    await pool.query(
      "INSERT INTO app.clients(tenant_id,kind,name) VALUES ($1,'individual','Lakshmi Narayanan') RETURNING id",
      [A],
    )
  ).rows[0].id as string;
  await pool.query("INSERT INTO app.contacts(tenant_id,client_id,name) VALUES ($1,$2,'Ravi Narayanan')", [
    A,
    client,
  ]);
  const project = (
    await pool.query(
      "INSERT INTO app.projects(tenant_id,client_id,name) VALUES ($1,$2,'Flat') RETURNING id",
      [A, client],
    )
  ).rows[0].id as string;
  planId = (
    await pool.query(
      "INSERT INTO app.floor_plans(tenant_id,project_id,name,source_kind,schema_version,data) VALUES ($1,$2,'Plan','image',1,'{}'::jsonb) RETURNING id",
      [A, project],
    )
  ).rows[0].id as string;
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("readings of a plan's picture", () => {
  it("go straight to ready when the covering was sure of itself", async () => {
    const made = await start();
    expect(made).toMatchObject({
      status: "waiting",
      floorPlanId: planId,
      crop: { left: 0, top: 0, width: 0.6, height: 1 },
      found: [],
      boxes: [],
      coveredKey: null,
    });
    expect(await found(made.id, true)).toBe(true);
    // Told twice, nothing changes the second time.
    expect(await found(made.id, true)).toBe(false);
    expect(await one(made.id)).toMatchObject({
      status: "ready",
      width: 840,
      height: 900,
      found: [phone],
      boxes: [phone],
      confidence: 91,
      reviewWhy: null,
      coveredSha256: sha("c"),
    });
    // Another workspace sees nothing of it.
    expect(await one(made.id, B)).toBeUndefined();
  });

  it("wait for a person when the covering was not sure, and are covered with exactly what that person says", async () => {
    const made = await start();
    await found(made.id, false);
    expect(await one(made.id)).toMatchObject({
      status: "review",
      reviewWhy: "low_confidence",
      coveredKey: null,
    });
    // Nothing can be sent from here: AI cannot be asked, and nothing is being read.
    const job = randomUUID();
    expect(await db.withTenant(A, (tx) => startPlanRead(tx, { id: made.id, aiJobId: job }))).toBe(false);
    // A cover cannot be saved before a person has spoken.
    const key = { key: `tenants/${A}/plan_readings/${made.id}/covered.png`, sha256: sha("e") };
    expect(await db.withTenant(A, (tx) => savePlanCover(tx, { id: made.id, ...key }))).toBe(false);

    const said = await db.withTenant(A, (tx) =>
      coverPlanReading(tx, { id: made.id, boxes: [phone, drawn], userId: null }),
    );
    expect(said).toMatchObject({ status: "waiting", boxes: [phone, drawn], found: [phone] });
    expect(said?.reviewedAt).toBeInstanceOf(Date);
    // The worker's finding step does not run over a person's say.
    expect(await found(made.id, true)).toBe(false);
    expect(await db.withTenant(A, (tx) => savePlanCover(tx, { id: made.id, ...key }))).toBe(true);
    expect(await one(made.id)).toMatchObject({
      status: "ready",
      boxes: [phone, drawn],
      coveredSha256: sha("e"),
    });

    // Ready, the boxes may still be changed: the covered copy is made again.
    expect(
      (await db.withTenant(A, (tx) => coverPlanReading(tx, { id: made.id, boxes: [], userId: null })))
        ?.status,
    ).toBe("waiting");
    expect(await one(made.id)).toMatchObject({ coveredKey: null, coveredSha256: null, boxes: [] });
    await db.withTenant(A, (tx) => savePlanCover(tx, { id: made.id, ...key }));

    // Asked of AI, and answered.
    expect(await db.withTenant(A, (tx) => startPlanRead(tx, { id: made.id, aiJobId: job }))).toBe(true);
    expect(await one(made.id)).toMatchObject({ status: "reading", aiJobId: job });
    // Once it is on its way the boxes are settled.
    expect(
      await db.withTenant(A, (tx) => coverPlanReading(tx, { id: made.id, boxes: [], userId: null })),
    ).toBeNull();
    const rooms = [{ name: "Bed room", width: "10'0\"", length: "12'0\"" }];
    expect(await db.withTenant(A, (tx) => finishPlanRead(tx, { id: made.id, rooms }))).toBe(true);
    expect(await db.withTenant(A, (tx) => finishPlanRead(tx, { id: made.id, reason: "all_failed" }))).toBe(
      false,
    );
    expect(await one(made.id)).toMatchObject({ status: "read", rooms, reason: null });
  });

  it("end by hand with the reason when AI did not answer, or the picture could not be worked on", async () => {
    const unread = await start();
    await found(unread.id, true);
    await db.withTenant(A, (tx) => startPlanRead(tx, { id: unread.id, aiJobId: randomUUID() }));
    await db.withTenant(A, (tx) => finishPlanRead(tx, { id: unread.id, reason: "allowance_used" }));
    expect(await one(unread.id)).toMatchObject({ status: "by_hand", reason: "allowance_used", rooms: null });

    const broken = await start();
    expect(
      await db.withTenant(A, (tx) => failPlanReading(tx, { id: broken.id, reason: "not_a_picture" })),
    ).toBe(true);
    expect(await db.withTenant(A, (tx) => failPlanReading(tx, { id: broken.id, reason: "again" }))).toBe(
      false,
    );
    expect(await one(broken.id)).toMatchObject({ status: "failed", reason: "not_a_picture" });
  });

  it("can never be marked as on their way without a covered copy", async () => {
    const made = await start();
    await expect(
      pool.query("UPDATE app.plan_readings SET status = 'ready' WHERE id = $1", [made.id]),
    ).rejects.toThrow(/plan_readings_covered/);
    await expect(
      pool.query("UPDATE app.plan_readings SET status = 'reading', covered_key = 'k' WHERE id = $1", [
        made.id,
      ]),
    ).rejects.toThrow(/plan_readings_asked/);
  });

  it("know the names on record for the plan's project, and go with their plan", async () => {
    expect((await db.withTenant(A, (tx) => planKnownNames(tx, planId))).sort()).toEqual([
      "Lakshmi Narayanan",
      "Ravi Narayanan",
    ]);
    expect(await db.withTenant(B, (tx) => planKnownNames(tx, planId))).toEqual([]);
    const list = await db.withTenant(A, (tx) => findPlanReadings(tx, { floorPlanId: planId }));
    expect(list.length).toBeGreaterThanOrEqual(5);
    // One reading removed: its two copies are named, so that they can be taken out of the store.
    const ready = list.find((r) => r.status === "read");
    const keys = await db.withTenant(A, (tx) => deletePlanReadings(tx, { id: ready?.id ?? "" }));
    expect(keys.sort()).toEqual([
      `tenants/${A}/plan_readings/${ready?.id ?? ""}/covered.png`,
      `tenants/${A}/plan_readings/${ready?.id ?? ""}/prepared.png`,
    ]);
    // The other workspace cannot remove what is not its own.
    expect(await db.withTenant(B, (tx) => deletePlanReadings(tx, { floorPlanId: planId }))).toEqual([]);
    const rest = await db.withTenant(A, (tx) => deletePlanReadings(tx, { floorPlanId: planId }));
    expect(rest.length).toBeGreaterThanOrEqual(3);
    expect(await db.withTenant(A, (tx) => findPlanReadings(tx, { floorPlanId: planId }))).toEqual([]);
  });
});
