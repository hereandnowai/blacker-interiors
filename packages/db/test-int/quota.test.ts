import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { consumeQuota } from "../src/quota.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
const spend = (tenantId: string, over: Partial<Parameters<typeof consumeQuota>[1]> = {}) =>
  db.withTenant(tenantId, (tx) =>
    consumeQuota(tx, { tenantId, scope: "maps", key: "tiles", period: "2026-10-10", cap: 5, ...over }),
  );

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `quota-a-${tag}`],
    [T2, `quota-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("consumeQuota", () => {
  it("counts up to the cap, says once when 80% is reached, and refuses what does not fit", async () => {
    expect(await spend(T1)).toEqual({ allowed: true, used: 1, cap: 5, crossed80: false });
    expect(await spend(T1, { units: 2 })).toEqual({ allowed: true, used: 3, cap: 5, crossed80: false });
    expect(await spend(T1)).toEqual({ allowed: true, used: 4, cap: 5, crossed80: true }); // 80%
    expect(await spend(T1, { units: 2 })).toEqual({ allowed: false, used: 4, cap: 5, crossed80: false });
    expect(await spend(T1)).toEqual({ allowed: true, used: 5, cap: 5, crossed80: false });
    expect(await spend(T1)).toEqual({ allowed: false, used: 5, cap: 5, crossed80: false });
    const row = await pool.query(
      "SELECT used, cap, alerted_80 FROM platform.quota_counters WHERE tenant_id=$1 AND period='2026-10-10'",
      [T1],
    );
    expect(row.rows).toEqual([{ used: "5", cap: "5", alerted_80: true }]);
  });

  it("keeps each tenant, period and key on its own counter", async () => {
    expect(await spend(T2)).toMatchObject({ allowed: true, used: 1 });
    expect(await spend(T1, { period: "2026-10-11" })).toMatchObject({ allowed: true, used: 1 });
    expect(await spend(T1, { key: "geocode" })).toMatchObject({ allowed: true, used: 1 });
    expect(await spend(T1, { scope: "email", key: "brevo" })).toMatchObject({ allowed: true, used: 1 });
  });

  it("follows a changed cap within the running period", async () => {
    expect(await spend(T1, { cap: 6 })).toMatchObject({ allowed: true, used: 6, cap: 6 });
    expect(await spend(T1, { cap: 3 })).toMatchObject({ allowed: false, used: 6, cap: 3 });
    expect(await spend(T1, { period: "zero", cap: 0 })).toMatchObject({ allowed: false, used: 0 });
  });

  it("never lets concurrent callers spend past the cap", async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () => spend(T2, { period: "race", cap: 7 }).then((r) => r.allowed)),
    );
    expect(results.filter(Boolean)).toHaveLength(7);
    const row = await pool.query(
      "SELECT used FROM platform.quota_counters WHERE tenant_id=$1 AND period='race'",
      [T2],
    );
    expect(row.rows[0].used).toBe("7");
  });

  it("cannot touch another tenant's counter or the platform pool, and rejects bad input", async () => {
    // Pinned to T2 while naming T1: row-level security refuses the insert.
    await expect(
      db.withTenant(T2, (tx) =>
        consumeQuota(tx, { tenantId: T1, scope: "maps", key: "tiles", period: "2026-10-10", cap: 5 }),
      ),
    ).rejects.toThrow();
    await expect(spend(T1, { cap: -1 })).rejects.toThrow(/whole numbers/);
    await expect(spend(T1, { units: 0 })).rejects.toThrow(/whole numbers/);
    await expect(spend(T1, { units: 1.5 })).rejects.toThrow(/whole numbers/);
    await expect(spend(T1, { key: "Tiles; DROP" })).rejects.toThrow(/Invalid quota name/);
  });
});
