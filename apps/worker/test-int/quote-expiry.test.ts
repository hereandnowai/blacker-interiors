import { createDb, seed } from "@designos/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RECURRING_JOBS } from "../src/jobs.js";
import { dispatch } from "../src/worker.js";
import { urls } from "./env.js";

// Needs the database only: the sweep is called through `dispatch`, exactly as the queue calls it.
const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const RUN = String(Date.now()).slice(-7);
let blacker = "";
let uae = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;

/** A quote with one version in the given state, valid until `validUntil` (an SQL expression). */
async function quote(tenant: string, tag: string, status: string, validUntil: string) {
  const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,$2)", [
    tenant,
    `Expiry ${tag}`,
  ]);
  const project = await one("INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,$2,$3)", [
    tenant,
    `Expiry ${tag}`,
    client,
  ]);
  const id = await one("INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,$3)", [
    tenant,
    project,
    `X-${RUN}-${tag}`,
  ]);
  const version = await one(
    `INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,status,currency,length_unit,area_unit,issue_date,valid_until)
     SELECT $1,$2,1,$3,t.base_currency,t.length_unit,t.area_unit,(${validUntil}) - 15,${validUntil}
       FROM platform.tenants t WHERE t.id = $1`,
    [tenant, id, status],
  );
  return { id, version };
}
const statusOf = async (version: string): Promise<string> =>
  (await pool.query("SELECT status FROM app.quote_versions WHERE id=$1", [version])).rows[0].status as string;
const sweep = (): Promise<unknown> => dispatch({ db }, "quote-expiry", {});

beforeAll(async () => {
  await seed(urls.platform);
  const id = async (slug: string): Promise<string> =>
    (await pool.query("SELECT id FROM platform.tenants WHERE slug=$1", [slug])).rows[0].id as string;
  blacker = await id("blacker");
  uae = await id("test-interiors");
  await sweep(); // whatever other suites left to expire
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("quote-expiry", () => {
  it("is scheduled", () => {
    expect(RECURRING_JOBS.map((j) => j.name)).toContain("quote-expiry");
  });

  it("expires issued quotes past their validity in every live workspace, once, and writes it down", async () => {
    // Two days ago is past on every calendar; two days ahead is not.
    const past = await quote(blacker, "past", "issued", "current_date - 2");
    const valid = await quote(blacker, "valid", "issued", "current_date + 2");
    const draft = await quote(blacker, "draft", "draft", "current_date - 2");
    const theirs = await quote(uae, "uae", "issued", "current_date - 2");
    const paused = await one(
      "INSERT INTO platform.tenants(slug,name,status,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$1,'suspended','IN','INR','en','mm','sqm','Asia/Kolkata')",
      [`paused-x-${RUN}`],
    );
    const asleep = await quote(paused, "paused", "issued", "current_date - 2");

    const live = (
      await pool.query("SELECT count(*)::int AS n FROM platform.tenants WHERE status IN ('trial','active')")
    ).rows[0].n as number;
    expect(await sweep()).toEqual({ tenants: live, expired: 2 });
    expect(await sweep()).toEqual({ tenants: live, expired: 0 });

    expect(await statusOf(past.version)).toBe("expired");
    expect(await statusOf(theirs.version)).toBe("expired");
    expect(await statusOf(valid.version)).toBe("issued");
    expect(await statusOf(draft.version)).toBe("draft");
    expect(await statusOf(asleep.version)).toBe("issued");
    const closed = await pool.query("SELECT closed_at, closed_by FROM app.quote_versions WHERE id=$1", [
      past.version,
    ]);
    expect(closed.rows[0].closed_at).toBeInstanceOf(Date);
    expect(closed.rows[0].closed_by).toBeNull();

    // Each workspace's audit log holds its own expiry, as the system's doing.
    const audit = await pool.query(
      "SELECT tenant_id, actor_kind, action, after FROM app.audit_events WHERE entity_type='quote' AND entity_id = ANY($1) ORDER BY tenant_id",
      [[past.id, valid.id, draft.id, theirs.id, asleep.id]],
    );
    expect(audit.rows).toHaveLength(2);
    expect(audit.rows.map((r) => [r.tenant_id as string, r.actor_kind, r.action]).sort()).toEqual(
      [
        [blacker, "system", "system.quote.expired"],
        [uae, "system", "system.quote.expired"],
      ].sort(),
    );
    expect(audit.rows[0].after).toMatchObject({ versionNo: 1 });
    expect((audit.rows[0].after as { validUntil: string }).validUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
