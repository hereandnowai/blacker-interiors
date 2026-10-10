import { randomUUID } from "node:crypto";
import { DEFAULT_SCORING } from "@designos/config";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { findLeads } from "../src/leads.js";
import { saveScoring, scoringSettings } from "../src/scoring.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const lead = (tenant: string, name: string, over: Record<string, unknown> = {}): Promise<string> => {
  const cols = Object.keys(over);
  return one(
    `INSERT INTO app.leads(tenant_id,name${cols.map((c) => `,${c}`).join("")}) VALUES ($1,$2${cols.map((_, i) => `,$${String(i + 3)}`).join("")})`,
    [tenant, name, ...Object.values(over)],
  );
};
const activity = (tenant: string, leadId: string, kind: string, when: string): Promise<pg.QueryResult> =>
  pool.query(`INSERT INTO app.activities(tenant_id,lead_id,kind,${when}) VALUES ($1,$2,$3,now())`, [
    tenant,
    leadId,
    kind,
  ]);
const scoreOf = async (id: string, tenant = T1): Promise<number | undefined> =>
  (await db.withTenant(tenant, (tx) => findLeads(tx, { id })))[0]?.score;
const hour = 3_600_000;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `score-a-${tag}`],
    [T2, `score-b-${tag}`],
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

describe("lead score", () => {
  it("adds the source, a first response in time and a finished site visit, with the default weights", async () => {
    expect(await db.withTenant(T1, (tx) => scoringSettings(tx))).toEqual(DEFAULT_SCORING);
    const id = await lead(T1, "Referral", {
      source: "referral",
      first_response_due_at: new Date(Date.now() + hour),
    });
    expect(await scoreOf(id)).toBe(30);
    await activity(T1, id, "site_visit", "due_at"); // planned only: not yet a visit
    expect(await scoreOf(id)).toBe(30);
    await activity(T1, id, "call", "done_at"); // answered within the time allowed
    expect(await scoreOf(id)).toBe(50);
    await pool.query("UPDATE app.activities SET done_at = now() WHERE lead_id=$1 AND kind='site_visit'", [
      id,
    ]);
    expect(await scoreOf(id)).toBe(80);
  });

  it("gives nothing for a late response, an unknown budget or a source with no points", async () => {
    const late = await lead(T1, "Late", {
      source: "other",
      first_response_due_at: new Date(Date.now() - hour),
    });
    await activity(T1, late, "call", "done_at");
    expect(await scoreOf(late)).toBe(5); // the source only
    await db.withTenant(T1, (tx) =>
      saveScoring(tx, {
        tenantId: T1,
        settings: { ...DEFAULT_SCORING, sources: { referral: 30 } },
        userId: null,
      }),
    );
    expect(await scoreOf(late)).toBe(0);
  });

  it("takes the highest budget band reached, from the upper budget or else the lower one, and caps at 100", async () => {
    await db.withTenant(T1, (tx) =>
      saveScoring(tx, {
        tenantId: T1,
        settings: {
          budgetBands: [
            { fromMinor: 150_000_000, points: 25 },
            { fromMinor: 50_000_000, points: 10 },
            { fromMinor: 300_000_000, points: 60 },
          ],
          sources: { referral: 50, website: 5 },
          respondedInTime: 20,
          siteVisitDone: 30,
        },
        userId: null,
      }),
    );
    // Saved in order of amount, whatever order they were entered in.
    expect(
      (await db.withTenant(T1, (tx) => scoringSettings(tx))).budgetBands.map((b) => b.fromMinor),
    ).toEqual([50_000_000, 150_000_000, 300_000_000]);
    const budget = (name: string, min: number | null, max: number | null): Promise<string> =>
      lead(T1, name, {
        source: "website",
        ...(min === null ? {} : { budget_min_minor: min }),
        ...(max === null ? {} : { budget_max_minor: max }),
        ...(min === null && max === null ? {} : { budget_currency: "INR" }),
      });
    expect(await scoreOf(await budget("none", null, null))).toBe(5);
    expect(await scoreOf(await budget("below", null, 49_999_999))).toBe(5);
    expect(await scoreOf(await budget("first band", null, 50_000_000))).toBe(15);
    expect(await scoreOf(await budget("range", 60_000_000, 200_000_000))).toBe(30); // upper budget decides
    expect(await scoreOf(await budget("from only", 160_000_000, null))).toBe(30);
    const top = await lead(T1, "Everything", {
      source: "referral",
      budget_max_minor: 500_000_000,
      budget_currency: "INR",
      first_response_due_at: new Date(Date.now() + hour),
    });
    await activity(T1, top, "site_visit", "done_at");
    expect(await scoreOf(top)).toBe(100); // 60 + 50 + 20 + 30 would be 160
  });

  it("sorts by score, pages through equal scores, and keeps each tenant's weights apart", async () => {
    const all = await db.withTenant(T1, (tx) => findLeads(tx, { sort: "score", limit: 200 }));
    const scores = all.map((l) => l.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(all[0]?.name).toBe("Everything");

    const paged: string[] = [];
    let cursor: { at: string; id: string; score: number } | undefined;
    for (let page = 0; page < 20; page += 1) {
      const rows = await db.withTenant(T1, (tx) =>
        findLeads(tx, { sort: "score", limit: 3, ...(cursor ? { cursor } : {}) }),
      );
      if (rows.length === 0) break;
      paged.push(...rows.map((l) => l.id));
      const last = rows.at(-1);
      cursor = last ? { at: last.createdAtExact, id: last.id, score: last.score } : undefined;
    }
    expect(paged).toEqual(all.map((l) => l.id)); // no lead skipped or repeated

    const other = await lead(T2, "Other tenant referral", { source: "referral" });
    expect(await scoreOf(other, T2)).toBe(30); // default weights there, not T1's 50
    await pool.query("INSERT INTO app.tenant_settings(tenant_id,key,value) VALUES ($1,'crm.scoring',$2)", [
      T2,
      '{"sources":"all"}',
    ]);
    expect(await scoreOf(other, T2)).toBe(30); // a broken stored value falls back to the defaults
  });
});
