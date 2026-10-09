import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assignLead, assignmentSettings, leadTakers, saveAssignment } from "../src/assignment.js";
import { createDb } from "../src/client.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let asha = "";
let ravi = "";
let devi = "";
let designer = "";
let outsider = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const save = (settings: Parameters<typeof saveAssignment>[1]["settings"], tenantId = T1) =>
  db.withTenant(tenantId, (tx) => saveAssignment(tx, { tenantId, settings, userId: null }));
const assign = (lead: { source: string; city?: string | null; locality?: string | null }, tenantId = T1) =>
  db.withTenant(tenantId, (tx) => assignLead(tx, tenantId, lead));

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `assign-a-${tag}`],
    [T2, `assign-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
  const user = (name: string): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name) VALUES ($1,$2)", [
      `${name.toLowerCase()}-${tag}@assign.example`,
      name,
    ]);
  asha = await user("Asha");
  ravi = await user("Ravi");
  devi = await user("Devi");
  designer = await user("Dinesh");
  outsider = await user("Omar");
  const role = async (tenant: string, key: string, canTakeLeads: boolean): Promise<string> => {
    const id = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,$2,$2)", [tenant, key]);
    if (canTakeLeads)
      await pool.query(
        "INSERT INTO app.role_permissions(tenant_id,role_id,permission) VALUES ($1,$2,'leads.read')",
        [tenant, id],
      );
    return id;
  };
  const sales = await role(T1, "sales", true);
  const design = await role(T1, "design", false);
  const otherSales = await role(T2, "sales", true);
  for (const [tenant, userId, roleId] of [
    [T1, asha, sales],
    [T1, ravi, sales],
    [T1, devi, sales],
    [T1, designer, design],
    [T2, outsider, otherSales],
  ] as const) {
    await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
      tenant,
      userId,
      roleId,
    ]);
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("lead assignment", () => {
  it("lists who can take leads: active members whose role includes leads.read, by name", async () => {
    const takers = await db.withTenant(T1, (tx) => leadTakers(tx));
    expect(takers.map((t) => t.name)).toEqual(["Asha", "Devi", "Ravi"]);
    expect((await db.withTenant(T2, (tx) => leadTakers(tx))).map((t) => t.name)).toEqual(["Omar"]);
  });

  it("assigns nobody until something is set up", async () => {
    expect(await db.withTenant(T1, (tx) => assignmentSettings(tx))).toEqual({ rules: [], roundRobin: [] });
    expect(await assign({ source: "website", city: "Chennai" })).toBeNull();
  });

  it("refuses settings that name someone who cannot take leads, and saves nothing", async () => {
    expect(await save({ rules: [], roundRobin: [asha, designer] })).toEqual({
      saved: false,
      notTakers: [designer],
    });
    expect(
      await save({ rules: [{ field: "city", value: "Chennai", userId: outsider }], roundRobin: [asha] }),
    ).toEqual({ saved: false, notTakers: [outsider] });
    expect(await db.withTenant(T1, (tx) => assignmentSettings(tx))).toEqual({ rules: [], roundRobin: [] });
  });

  it("gives leads to the people in the round in turn, also when they arrive together", async () => {
    expect(await save({ rules: [], roundRobin: [asha, ravi, devi] })).toEqual({ saved: true });
    const first = [];
    for (let i = 0; i < 4; i += 1) first.push(await assign({ source: "website" }));
    expect(first).toEqual([asha, ravi, devi, asha]);
    const together = await Promise.all(Array.from({ length: 6 }, () => assign({ source: "walk_in" })));
    const counts = [asha, ravi, devi].map((u) => together.filter((x) => x === u).length);
    expect(counts).toEqual([2, 2, 2]);
  });

  it("lets a rule by source or area win over the round, without using up a turn", async () => {
    await save({
      rules: [
        { field: "locality", value: "Anna Nagar", userId: devi },
        { field: "source", value: "referral", userId: ravi },
      ],
      roundRobin: [asha, ravi],
    });
    const next = await assign({ source: "website", city: "Madurai" }); // whoever is next in the round
    expect(await assign({ source: "referral", city: "Madurai" })).toBe(ravi);
    expect(await assign({ source: "website", locality: " anna NAGAR" })).toBe(devi);
    const after = await assign({ source: "website", city: "Madurai" });
    expect(new Set([next, after])).toEqual(new Set([asha, ravi])); // the two rule matches did not move the round
  });

  it("skips someone who has left or lost access to leads, without touching the settings", async () => {
    await save({ rules: [{ field: "source", value: "referral", userId: ravi }], roundRobin: [ravi, devi] });
    await pool.query("UPDATE app.memberships SET status='disabled' WHERE tenant_id=$1 AND user_id=$2", [
      T1,
      ravi,
    ]);
    try {
      expect(await assign({ source: "referral" })).toBe(devi); // the rule's person is gone: the round decides
      expect(await assign({ source: "website" })).toBe(devi);
      expect((await db.withTenant(T1, (tx) => assignmentSettings(tx))).roundRobin).toEqual([ravi, devi]);
      await pool.query("UPDATE app.memberships SET status='disabled' WHERE tenant_id=$1 AND user_id=$2", [
        T1,
        devi,
      ]);
      expect(await assign({ source: "website" })).toBeNull();
    } finally {
      await pool.query("UPDATE app.memberships SET status='active' WHERE tenant_id=$1", [T1]);
    }
  });

  it("keeps each tenant's settings and round to itself, and ignores a stored value that is no longer valid", async () => {
    expect(await assign({ source: "referral" }, T2)).toBeNull();
    expect(await save({ rules: [], roundRobin: [outsider] }, T2)).toEqual({ saved: true });
    expect(await assign({ source: "referral" }, T2)).toBe(outsider);
    await pool.query(
      "UPDATE app.tenant_settings SET value = $2 WHERE tenant_id=$1 AND key='crm.assignment'",
      [T2, '{"roundRobin":"everyone"}'],
    );
    expect(await assign({ source: "referral" }, T2)).toBeNull();
  });
});
