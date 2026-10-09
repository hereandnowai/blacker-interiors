import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { leadsBySource, saveSourceCosts, sourceCosts } from "../src/sources.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();

const lead = async (tenant: string, source: string, createdAt: string, stage = "new"): Promise<void> => {
  const id = (
    await pool.query(
      "INSERT INTO app.leads(tenant_id,name,source,created_at) VALUES ($1,'Lead',$2,$3) RETURNING id",
      [tenant, source, createdAt],
    )
  ).rows[0].id as string;
  if (stage !== "new") {
    await pool.query(
      "UPDATE app.leads SET stage_id = (SELECT id FROM app.pipeline_stages WHERE tenant_id=$1 AND key=$2), lost_reason_id = CASE WHEN $2='lost' THEN (SELECT id FROM app.lost_reasons WHERE tenant_id=$1 AND key='price') END WHERE id=$3",
      [tenant, stage, id],
    );
  }
};

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug, zone] of [
    [T1, `src-a-${tag}`, "Asia/Kolkata"],
    [T2, `src-b-${tag}`, "Asia/Dubai"],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm',$3)",
      [id, slug, zone],
    );
  }
  // September and October 2026 in India (UTC+5:30). Midnight on 1 October there is 18:30 UTC on 30 September.
  await lead(T1, "referral", "2026-10-05T10:00:00+05:30", "won");
  await lead(T1, "referral", "2026-10-06T10:00:00+05:30", "lost");
  await lead(T1, "referral", "2026-10-07T10:00:00+05:30");
  await lead(T1, "website", "2026-10-01T00:00:00+05:30", "won"); // the first instant of October
  await lead(T1, "website", "2026-09-30T23:59:59+05:30"); // the last second of September
  await lead(T1, "walk_in", "2026-10-31T23:59:59+05:30");
  await lead(T1, "walk_in", "2026-11-01T00:00:00+05:30"); // November
  await lead(T2, "referral", "2026-10-05T10:00:00+04:00");
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("leads by source", () => {
  it("counts the leads created in a month of the tenant's own clock, with where they stand now", async () => {
    const october = await db.withTenant(T1, (tx) => leadsBySource(tx, "2026-10"));
    expect(october).toEqual([
      { source: "referral", leads: 3, won: 1, lost: 1, open: 1 },
      { source: "walk_in", leads: 1, won: 0, lost: 0, open: 1 },
      { source: "website", leads: 1, won: 1, lost: 0, open: 0 },
    ]);
    expect(await db.withTenant(T1, (tx) => leadsBySource(tx, "2026-09"))).toEqual([
      { source: "website", leads: 1, won: 0, lost: 0, open: 1 },
    ]);
    expect(await db.withTenant(T1, (tx) => leadsBySource(tx, "2026-12"))).toEqual([]);
    expect(await db.withTenant(T2, (tx) => leadsBySource(tx, "2026-10"))).toEqual([
      { source: "referral", leads: 1, won: 0, lost: 0, open: 1 },
    ]);
    await expect(db.withTenant(T1, (tx) => leadsBySource(tx, "October"))).rejects.toThrow(/month/);
    await expect(db.withTenant(T1, (tx) => leadsBySource(tx, "2026-13"))).rejects.toThrow(/month/);
  });

  it("keeps each tenant's monthly costs, validated, and ignores a stored value that is no longer valid", async () => {
    expect(await db.withTenant(T1, (tx) => sourceCosts(tx))).toEqual({});
    await db.withTenant(T1, (tx) =>
      saveSourceCosts(tx, { tenantId: T1, costs: { meta_ads: 2_500_000, referral: 0 }, userId: null }),
    );
    expect(await db.withTenant(T1, (tx) => sourceCosts(tx))).toEqual({ meta_ads: 2_500_000, referral: 0 });
    expect(await db.withTenant(T2, (tx) => sourceCosts(tx))).toEqual({});
    await expect(
      db.withTenant(T1, (tx) =>
        saveSourceCosts(tx, { tenantId: T1, costs: { meta_ads: 1.5 }, userId: null }),
      ),
    ).rejects.toThrow();
    await pool.query(
      "UPDATE app.tenant_settings SET value = '[1,2]' WHERE tenant_id=$1 AND key='crm.source_costs'",
      [T1],
    );
    expect(await db.withTenant(T1, (tx) => sourceCosts(tx))).toEqual({});
  });
});
