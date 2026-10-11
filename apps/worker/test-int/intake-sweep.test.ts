import { randomUUID } from "node:crypto";
import { INTAKE_ABANDONED_DAYS, intakeUploadKey, planReadingKey } from "@designos/config";
import { createDb, getPipeline, seed } from "@designos/db";
import { createMemoryStore } from "@designos/integrations-storage";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RECURRING_JOBS } from "../src/jobs.js";
import { dispatch } from "../src/worker.js";
import { urls } from "./env.js";

// Needs the database only: the sweep is called through `dispatch`, exactly as the queue calls it.
const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const store = createMemoryStore();
const PNG = new Uint8Array([137, 80, 78, 71]);
let blacker = "";
let uae = "";

/**
 * A visit of `days` ago with a plan that was sent, worked on and covered. Finished ones have their lead. Returns
 * the visit and the keys of its three files.
 */
async function visit(tenant: string, days: number, finished: boolean) {
  const id = randomUUID();
  const readingId = randomUUID();
  const keys = [
    intakeUploadKey(tenant, id, "image/png"),
    planReadingKey(tenant, readingId, "prepared"),
    planReadingKey(tenant, readingId, "covered"),
  ] as const;
  for (const key of keys) await store.put(key, PNG, "image/png");
  await pool.query(
    `INSERT INTO app.plan_readings(id,tenant_id,audience,status,source_key,source_type,source_sha256,
                                   prepared_key,covered_key,covered_sha256,width,height)
     VALUES ($1,$2,'visitor','ready',$3,'image/png',repeat('a',64),$4,$5,repeat('b',64),100,100)`,
    [readingId, tenant, keys[0], keys[1], keys[2]],
  );
  // The workspace's pipeline is made the first time it is asked for.
  const stage = finished
    ? (await db.withTenant(tenant, (tx) => getPipeline(tx, tenant))).stages.find((s) => s.kind === "open")
    : undefined;
  const lead = stage
    ? ((
        await pool.query(
          `INSERT INTO app.leads(tenant_id,stage_id,name,phone,source)
           VALUES ($1,$2,$3,'+919876500000','self_serve') RETURNING id`,
          [tenant, stage.id, `Sweep ${id.slice(0, 8)}`],
        )
      ).rows[0].id as string)
    : null;
  await pool.query(
    `INSERT INTO app.plan_intakes(id,tenant_id,token_hash,locale,consent,reading_id,rooms,rooms_from,
                                  lead_id,finished_at,created_at)
     VALUES ($1,$2,repeat('c',64),'en','granted',$3,$4::jsonb,$5,$6,
             CASE WHEN $6::uuid IS NULL THEN NULL ELSE now() - make_interval(days => $7::int) END,
             now() - make_interval(days => $7::int))`,
    [id, tenant, readingId, finished ? "[]" : null, finished ? "typed" : null, lead, days],
  );
  return { id, readingId, keys };
}
const there = async (table: "plan_intakes" | "plan_readings", id: string): Promise<boolean> =>
  (await pool.query(`SELECT 1 FROM app.${table} WHERE id = $1`, [id])).rowCount === 1;
const sweep = (storage: typeof store | null = store) => dispatch({ db, storage }, "intake-sweep", {});

beforeAll(async () => {
  await seed(urls.platform);
  const id = async (slug: string): Promise<string> =>
    (await pool.query("SELECT id FROM platform.tenants WHERE slug=$1", [slug])).rows[0].id as string;
  blacker = await id("blacker");
  uae = await id("test-interiors");
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("intake-sweep", () => {
  it("runs on a schedule", () => {
    expect(RECURRING_JOBS.map((j) => j.name)).toContain("intake-sweep");
  });

  it("removes a visit nobody can come back to, with every copy of the plan that was sent", async () => {
    const since = (await pool.query("SELECT now() AS t")).rows[0].t as Date;
    const old = await visit(blacker, INTAKE_ABANDONED_DAYS + 1, false);
    const other = await visit(uae, INTAKE_ABANDONED_DAYS + 3, false);
    const recent = await visit(blacker, INTAKE_ABANDONED_DAYS - 2, false);
    const finished = await visit(blacker, INTAKE_ABANDONED_DAYS + 30, true);

    const result = (await sweep()) as { removed: number };
    expect(result.removed).toBeGreaterThanOrEqual(2);
    for (const gone of [old, other]) {
      expect(await there("plan_intakes", gone.id)).toBe(false);
      expect(await there("plan_readings", gone.readingId)).toBe(false);
      for (const key of gone.keys) expect(await store.get(key)).toBeNull();
    }
    // A visit that can still be picked up stays, and so does one that ended as a lead, however old.
    for (const kept of [recent, finished]) {
      expect(await there("plan_intakes", kept.id)).toBe(true);
      expect(await there("plan_readings", kept.readingId)).toBe(true);
      for (const key of kept.keys) expect(await store.get(key)).not.toBeNull();
    }
    // Written down as the system's doing, per workspace: how many, never whose.
    const audit = await pool.query(
      `SELECT tenant_id, actor_kind, after FROM app.audit_events
        WHERE action = 'system.plan_intake.abandoned_removed' AND created_at >= $1 ORDER BY created_at`,
      [since],
    );
    expect(audit.rows.map((r) => r.tenant_id as string).sort()).toEqual([blacker, uae].sort());
    for (const row of audit.rows)
      expect(row).toMatchObject({ actor_kind: "system", after: { olderThanDays: INTAKE_ABANDONED_DAYS } });

    // Run again: nothing is left to remove, and nothing more is written down.
    expect(((await sweep()) as { removed: number }).removed).toBe(0);
    const again = await pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE action = 'system.plan_intake.abandoned_removed' AND created_at >= $1",
      [since],
    );
    expect(again.rows[0].n).toBe(audit.rows.length);
  });

  it("removes nothing where it has no object store: the files could not be removed", async () => {
    const old = await visit(blacker, INTAKE_ABANDONED_DAYS + 1, false);
    expect(await sweep(null)).toEqual({ tenants: 0, removed: 0, skipped: "no_storage" });
    expect(await there("plan_intakes", old.id)).toBe(true);
    await sweep();
    expect(await there("plan_intakes", old.id)).toBe(false);
  });
});
