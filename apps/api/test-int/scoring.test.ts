import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const ADMIN = "admin@test-interiors.example";
const EXEC = "score-exec@test-interiors.example";
const BLACKER = "admin@blacker.example";

// Test Interiors (AED) is used so that Blacker, which other suites share, keeps the default weights.
const call = (method: "get" | "post" | "put", path: string, email: string, tenant = "test-interiors") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const create = async (body: Record<string, unknown>): Promise<{ id: string; score: number }> =>
  (await call("post", "/leads", ADMIN).send(body).expect(201)).body as { id: string; score: number };
const scoreOf = async (id: string): Promise<number> =>
  (await call("get", `/leads/${id}`, ADMIN).expect(200)).body.score as number;

beforeAll(async () => {
  h = await startApp();
  await h.addUser(EXEC, "Asha Exec", "test-interiors", "sales_executive");
});

afterAll(async () => {
  await h.close();
});

describe("lead score", () => {
  it("starts from the default weights and scores a lead as things happen on it", async () => {
    const defaults = (await call("get", "/crm/scoring", ADMIN).expect(200)).body;
    expect(defaults).toMatchObject({ budgetBands: [], respondedInTime: 20, siteVisitDone: 30 });
    expect(defaults.sources.referral).toBe(30);

    const lead = await create({ name: "Score me", source: "referral" });
    expect(lead.score).toBe(30);
    await call("post", `/leads/${lead.id}/activities`, ADMIN).send({ kind: "call" }).expect(201);
    expect(await scoreOf(lead.id)).toBe(50); // answered in time
    await call("post", `/leads/${lead.id}/activities`, ADMIN).send({ kind: "site_visit" }).expect(201);
    expect(await scoreOf(lead.id)).toBe(80);
  });

  it("lets a manager change the weights, validated and audited, with the new score showing at once", async () => {
    await call("get", "/crm/scoring", EXEC).expect(403);
    const weights = {
      budgetBands: [
        { fromMinor: 20_000_000, points: 40 },
        { fromMinor: 5_000_000, points: 15 },
      ],
      sources: { referral: 10, website: 5 },
      respondedInTime: 0,
      siteVisitDone: 20,
    };
    await call("put", "/crm/scoring", EXEC).send(weights).expect(403);
    await call("put", "/crm/scoring", ADMIN)
      .send({ ...weights, siteVisitDone: 101 })
      .expect(400);
    await call("put", "/crm/scoring", ADMIN)
      .send({ ...weights, sources: { billboard: 5 } })
      .expect(400);
    const saved = await call("put", "/crm/scoring", ADMIN).send(weights).expect(200);
    expect(saved.body.budgetBands.map((b: { fromMinor: number }) => b.fromMinor)).toEqual([
      5_000_000, 20_000_000,
    ]);

    const big = await create({ name: "Villa fit-out", source: "website", budgetMaxMinor: 25_000_000 });
    const small = await create({ name: "One wardrobe", source: "website", budgetMaxMinor: 6_000_000 });
    const none = await create({ name: "No budget", source: "email" });
    expect([big.score, small.score, none.score]).toEqual([45, 20, 0]);
    expect((await call("get", "/crm/scoring", BLACKER, "blacker").expect(200)).body.sources.referral).toBe(
      30,
    );
    const audit = await h.pool.query(
      "SELECT action, after->'siteVisitDone' AS visit FROM app.audit_events WHERE entity_type='crm_scoring'",
    );
    expect(audit.rows).toEqual([{ action: "PUT /crm/scoring", visit: 20 }]);
  });

  it("lists leads by score, paging without gaps, and refuses a cursor from the other order", async () => {
    const all = (await call("get", "/leads?sort=score&limit=100", ADMIN).expect(200)).body.items as {
      id: string;
      score: number;
    }[];
    expect(all.map((l) => l.score)).toEqual([...all.map((l) => l.score)].sort((a, b) => b - a));
    expect(all[0]?.score).toBeGreaterThanOrEqual(45);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await call(
        "get",
        `/leads?sort=score&limit=2${cursor ? `&cursor=${cursor}` : ""}`,
        ADMIN,
      ).expect(200);
      seen.push(...(page.body.items as { id: string }[]).map((l) => l.id));
      cursor = page.body.nextCursor as string | null;
    } while (cursor);
    expect(seen).toEqual(all.map((l) => l.id));

    const newest = await call("get", "/leads?limit=1", ADMIN).expect(200);
    await call("get", `/leads?sort=score&cursor=${newest.body.nextCursor as string}`, ADMIN).expect(400);
    await call("get", "/leads?sort=random", ADMIN).expect(400);
  });
});

describe("lead sources", () => {
  const thisMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" })
    .format(new Date())
    .slice(0, 7);
  interface Row {
    source: string;
    leads: number;
    won: number;
    monthlyCostMinor: number | null;
    costPerLeadMinor: number | null;
    costPerWinMinor: number | null;
  }
  const report = async (query = ""): Promise<{ month: string; currency: string; items: Row[] }> =>
    (await call("get", `/crm/sources${query}`, ADMIN).expect(200)).body as {
      month: string;
      currency: string;
      items: Row[];
    };

  it("reports every source for the current month of the workspace, without costs until they are entered", async () => {
    const r = await report();
    expect([r.month, r.currency]).toEqual([thisMonth, "AED"]);
    expect(r.items).toHaveLength(12);
    const website = r.items.find((i) => i.source === "website");
    expect(website?.leads).toBeGreaterThanOrEqual(2); // the two created above
    expect(website).toMatchObject({ monthlyCostMinor: null, costPerLeadMinor: null, costPerWinMinor: null });
    expect((await report("?month=2020-01")).items.every((i) => i.leads === 0)).toBe(true);
    await call("get", "/crm/sources?month=2026-13", ADMIN).expect(400);
    await call("get", "/crm/sources", EXEC).expect(403); // counts leads the executive may not see
  });

  it("works out the cost per lead and per win from the monthly cost, in whole minor units", async () => {
    await call("put", "/crm/source-costs", EXEC)
      .send({ costs: { website: 100 } })
      .expect(403);
    await call("put", "/crm/source-costs", ADMIN)
      .send({ costs: { website: 10.5 } })
      .expect(400);
    await call("put", "/crm/source-costs", ADMIN)
      .send({ costs: { billboard: 100 } })
      .expect(400);
    const saved = await call("put", "/crm/source-costs", ADMIN)
      .send({ costs: { website: 100_000, referral: 0, meta_ads: 500_000 } })
      .expect(200);
    expect(saved.body).toEqual({ costs: { website: 100_000, referral: 0, meta_ads: 500_000 } });

    // Win one of the website leads, then read the report again.
    const leads = (await call("get", "/leads?source=website&limit=100", ADMIN).expect(200)).body.items as {
      id: string;
    }[];
    const pipeline = (await call("get", "/pipeline", ADMIN).expect(200)).body as {
      stages: { id: string; kind: string }[];
    };
    await call("post", `/leads/${leads[0]?.id ?? ""}/move`, ADMIN)
      .send({ stageId: pipeline.stages.find((s) => s.kind === "won")?.id })
      .expect(200);
    const r = await report();
    const website = r.items.find((i) => i.source === "website");
    expect(website?.won).toBe(1);
    expect(website?.monthlyCostMinor).toBe(100_000);
    expect(website?.costPerWinMinor).toBe(100_000);
    expect(website?.costPerLeadMinor).toBe(Math.round(100_000 / (website?.leads ?? 1)));
    // A source that costs money and brought nobody has no cost per lead to show.
    expect(r.items.find((i) => i.source === "meta_ads")).toMatchObject({
      leads: 0,
      monthlyCostMinor: 500_000,
      costPerLeadMinor: null,
      costPerWinMinor: null,
    });
    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='crm_source_costs'",
    );
    expect(audit.rows).toEqual([{ action: "PUT /crm/source-costs" }]);
  });
});
