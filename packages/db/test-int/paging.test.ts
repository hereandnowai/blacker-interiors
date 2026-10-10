import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findAuditEvents } from "../src/audit.js";
import { createDb } from "../src/client.js";
import { findClients } from "../src/clients.js";
import { findLeads } from "../src/leads.js";
import { isExactTime, pageAfter, type PageAfter } from "../src/paging.js";
import { findProjects } from "../src/projects.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T = randomUUID();
const ROWS = 7;

interface Paged {
  id: string;
  createdAt: Date;
  createdAtExact: string;
}

/** Reads the whole list three rows at a time, the way "show more" does, and returns the ids in the order seen. */
async function readAll(page: (cursor: PageAfter | undefined) => Promise<Paged[]>): Promise<string[]> {
  const seen: string[] = [];
  let cursor: PageAfter | undefined;
  for (let pages = 0; pages < ROWS; pages++) {
    const rows = await page(cursor);
    seen.push(...rows.map((r) => r.id));
    const last = rows.at(-1);
    if (!last || rows.length < 3) break;
    cursor = { at: last.createdAtExact, id: last.id };
  }
  return seen;
}

beforeAll(async () => {
  await pool.query(
    "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
    [T, `paging-${T.slice(0, 6)}`],
  );
  // One statement each: every row of a list carries exactly the same creation time, as after an import.
  await pool.query(
    "INSERT INTO app.leads(tenant_id,name) SELECT $1, 'Lead ' || g FROM generate_series(1,$2::int) g",
    [T, ROWS],
  );
  await pool.query(
    "INSERT INTO app.clients(tenant_id,name) SELECT $1, 'Client ' || g FROM generate_series(1,$2::int) g",
    [T, ROWS],
  );
  await pool.query(
    "INSERT INTO app.projects(tenant_id,name,client_id) SELECT tenant_id, 'Project of ' || name, id FROM app.clients WHERE tenant_id=$1",
    [T],
  );
  await pool.query(
    "INSERT INTO app.audit_events(tenant_id,actor_kind,action,entity_type,entity_id) SELECT $1,'system','test.paging','fixture', g::text FROM generate_series(1,$2::int) g",
    [T, ROWS],
  );
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("paging through rows saved in the same instant", () => {
  const cases: [string, (cursor: PageAfter | undefined) => Promise<Paged[]>][] = [
    [
      "leads, newest first",
      (cursor) => db.withTenant(T, (tx) => findLeads(tx, { limit: 3, ...(cursor ? { cursor } : {}) })),
    ],
    [
      "clients",
      (cursor) => db.withTenant(T, (tx) => findClients(tx, { limit: 3, ...(cursor ? { cursor } : {}) })),
    ],
    [
      "projects",
      (cursor) => db.withTenant(T, (tx) => findProjects(tx, { limit: 3, ...(cursor ? { cursor } : {}) })),
    ],
    [
      "audit events",
      (cursor) =>
        db.withTenant(T, (tx) =>
          findAuditEvents(tx, { action: "test.paging", limit: 3, ...(cursor ? { cursor } : {}) }),
        ),
    ],
  ];

  it.each(cases)("shows every row once: %s", async (_name, page) => {
    const seen = await readAll(page);
    expect(seen).toHaveLength(ROWS);
    expect(new Set(seen).size).toBe(ROWS);
  });

  it("shows every lead once when sorted by score", async () => {
    const seen: string[] = [];
    let cursor: (PageAfter & { score: number }) | undefined;
    for (let pages = 0; pages < ROWS; pages++) {
      const rows = await db.withTenant(T, (tx) =>
        findLeads(tx, { sort: "score", limit: 3, ...(cursor ? { cursor } : {}) }),
      );
      seen.push(...rows.map((r) => r.id));
      const last = rows.at(-1);
      if (!last || rows.length < 3) break;
      cursor = { at: last.createdAtExact, id: last.id, score: last.score };
    }
    expect(new Set(seen).size).toBe(ROWS);
    expect(seen).toHaveLength(ROWS);
  });

  it("gives the creation time out to the microsecond and takes back nothing else", async () => {
    const [lead] = await db.withTenant(T, (tx) => findLeads(tx, { limit: 1 }));
    expect(lead?.createdAtExact).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
    expect(new Date(lead?.createdAtExact ?? "").getTime()).toBe(lead?.createdAt.getTime());
    expect(isExactTime("2026-10-10T06:00:00.123456Z")).toBe(true);
    expect(isExactTime("2026-10-10T06:00:00.123Z")).toBe(true); // a cursor handed out before this change
    for (const bad of [
      "",
      "yesterday",
      "2026-10-10",
      "2026-13-40T99:00:00.000000Z",
      "2026-10-10T06:00:00+05:30",
    ])
      expect(isExactTime(bad), bad).toBe(false);
    const id = lead?.id ?? "";
    expect(() => pageAfter({ at: "now() --", id })).toThrow(/page boundary/);
    expect(() => pageAfter({ at: "2026-10-10T06:00:00.123456Z", id: "x" })).toThrow();
  });
});
