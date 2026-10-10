import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findActivities, openFollowUps } from "../src/activities.js";
import { createDb } from "../src/client.js";
import { convertLead } from "../src/conversion.js";
import { findLeads } from "../src/leads.js";
import { findProjects, projectMembers } from "../src/projects.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let asha = "";
let mani = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const lead = async (name: string, over: Record<string, unknown> = {}, stage = "won"): Promise<string> => {
  const cols = Object.keys(over);
  const id = await one(
    `INSERT INTO app.leads(tenant_id,name${cols.map((c) => `,${c}`).join("")}) VALUES ($1,$2${cols.map((_, i) => `,$${String(i + 3)}`).join("")})`,
    [T1, name, ...Object.values(over)],
  );
  if (stage !== "new") {
    await pool.query(
      "UPDATE app.leads SET stage_id = (SELECT id FROM app.pipeline_stages WHERE tenant_id=$1 AND key=$2) WHERE id=$3",
      [T1, stage, id],
    );
  }
  return id;
};
const convert = (leadId: string, over: Partial<Parameters<typeof convertLead>[1]> = {}, tenantId = T1) =>
  db.withTenant(tenantId, (tx) =>
    convertLead(tx, { tenantId, leadId, userId: mani, projectName: "Converted project", ...over }),
  );
const count = async (table: string, where: string, params: unknown[]): Promise<number> =>
  (await pool.query(`SELECT count(*)::int AS n FROM app.${table} WHERE ${where}`, params)).rows[0]
    .n as number;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `conv-a-${tag}`],
    [T2, `conv-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
  const user = (name: string): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name) VALUES ($1,$2)", [
      `${name.toLowerCase()}-${tag}@conv.example`,
      name,
    ]);
  asha = await user("Asha");
  mani = await user("Mani");
  const role = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales')", [T1]);
  for (const u of [asha, mani])
    await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
      T1,
      u,
      role,
    ]);
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("convertLead", () => {
  it("makes a client, a property and a project from a won lead, with its team and its history", async () => {
    const id = await lead("Meena Subramanian", {
      phone: "+919884225678",
      email: "meena@example.com",
      property_type: "apartment",
      configuration: "3BHK",
      locality: "Anna Nagar",
      city: "Chennai",
      budget_min_minor: 150_000_000,
      budget_max_minor: 250_000_000,
      budget_currency: "INR",
      notes: "Kitchen and two wardrobes first.",
      owner_user_id: asha,
    });
    await pool.query(
      "INSERT INTO app.activities(tenant_id,lead_id,kind,summary,done_at) VALUES ($1,$2,'call','First call',now() - interval '2 days'), ($1,$2,'site_visit','Measured',now() - interval '1 day')",
      [T1, id],
    );
    await pool.query(
      "INSERT INTO app.activities(tenant_id,lead_id,kind,summary,due_at,assignee_user_id) VALUES ($1,$2,'call','Send the agreement',now() + interval '1 day',$3)",
      [T1, id, asha],
    );

    const result = await convert(id, { projectName: "Anna Nagar flat interiors" });
    if (!result.ok) throw new Error(`conversion failed: ${result.reason}`);
    const client = await pool.query("SELECT * FROM app.clients WHERE id=$1", [result.clientId]);
    expect(client.rows[0]).toMatchObject({
      kind: "individual",
      name: "Meena Subramanian",
      phone: "+919884225678",
      email: "meena@example.com",
      owner_user_id: asha,
      source_lead_id: id,
      created_by: mani,
    });
    const property = await pool.query("SELECT * FROM app.properties WHERE id=$1", [result.propertyId]);
    expect(property.rows[0]).toMatchObject({
      client_id: result.clientId,
      label: null,
      property_type: "apartment",
      configuration: "3BHK",
      locality: "Anna Nagar",
      city: "Chennai",
      country: "IN",
    });
    const [project] = await db.withTenant(T1, (tx) => findProjects(tx, { id: result.projectId }));
    expect(project).toMatchObject({
      name: "Anna Nagar flat interiors",
      status: "planning",
      client: { id: result.clientId },
      property: { id: result.propertyId, configuration: "3BHK" },
      budgetMinMinor: 150_000_000,
      budgetMaxMinor: 250_000_000,
      budgetCurrency: "INR",
      scope: "Kitchen and two wardrobes first.",
      sourceLeadId: id,
    });
    // The lead's owner leads the project; the person who converted it is on the team.
    expect(
      (await db.withTenant(T1, (tx) => projectMembers(tx, result.projectId))).map((m) => [m.name, m.role]),
    ).toEqual([
      ["Asha", "lead"],
      ["Mani", "member"],
    ]);
    // The same history shows on the project and on the lead, and the open follow-up now points at the project.
    const onProject = await db.withTenant(T1, (tx) => findActivities(tx, { projectId: result.projectId }));
    const onLead = await db.withTenant(T1, (tx) => findActivities(tx, { leadId: id }));
    expect(onProject.map((a) => a.summary)).toEqual(["Send the agreement", "Measured", "First call"]);
    expect(onLead.map((a) => a.id)).toEqual(onProject.map((a) => a.id));
    const mine = await db.withTenant(T1, (tx) =>
      openFollowUps(tx, { assignee: asha, leads: "none", projects: { of: asha } }),
    );
    expect(mine.find((f) => f.summary === "Send the agreement")).toMatchObject({
      lead: { id },
      project: { id: result.projectId, name: "Anna Nagar flat interiors" },
    });
    // The lead stays won and says which project it became.
    const [after] = await db.withTenant(T1, (tx) => findLeads(tx, { id }));
    expect(after).toMatchObject({ status: "won", project: { id: result.projectId } });
  });

  it("can use an existing client, and makes no property when the lead does not say where or what", async () => {
    const existing = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Kumar Hospitality')", [
      T1,
    ]);
    const id = await lead("Kumar (new enquiry)", { property_type: "hospitality" });
    const result = await convert(id, { existingClientId: existing, projectName: "Kumar lobby" });
    expect(result).toMatchObject({ ok: true, clientId: existing, propertyId: null });
    expect(await count("clients", "tenant_id=$1 AND name='Kumar (new enquiry)'", [T1])).toBe(0);
    // Nobody owned the lead, so whoever converted it leads the project, alone.
    if (!result.ok) throw new Error("expected a conversion");
    expect(
      (await db.withTenant(T1, (tx) => projectMembers(tx, result.projectId))).map((m) => [m.name, m.role]),
    ).toEqual([["Mani", "lead"]]);
  });

  it("names a property by its configuration when that is all the lead knows, and can make a company client", async () => {
    const id = await lead("Office enquiry", { configuration: "2400 sq.ft office" });
    const result = await convert(id, { clientKind: "company" });
    if (!result.ok) throw new Error("expected a conversion");
    const property = await pool.query("SELECT label, country FROM app.properties WHERE id=$1", [
      result.propertyId,
    ]);
    expect(property.rows[0]).toEqual({ label: "2400 sq.ft office", country: null });
    const client = await pool.query("SELECT kind FROM app.clients WHERE id=$1", [result.clientId]);
    expect(client.rows[0].kind).toBe("company");
  });

  it("converts only a won lead, once, and never across tenants; a refusal changes nothing", async () => {
    const open = await lead("Still open", {}, "new");
    const before = await count("clients", "tenant_id=$1", [T1]);
    expect(await convert(open)).toEqual({ ok: false, reason: "not_won" });
    expect(await convert(randomUUID())).toEqual({ ok: false, reason: "not_found" });
    const won = await lead("Convert once");
    expect(await convert(won, {}, T2)).toEqual({ ok: false, reason: "not_found" });
    expect(await count("clients", "tenant_id=$1", [T1])).toBe(before);
    const first = await convert(won);
    if (!first.ok) throw new Error("expected a conversion");
    expect(await convert(won)).toEqual({
      ok: false,
      reason: "already_converted",
      projectId: first.projectId,
    });
    // Two people pressing "Convert" at the same moment: one project.
    const raced = await lead("Raced");
    const results = await Promise.all([convert(raced), convert(raced)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await count("projects", "source_lead_id=$1", [raced])).toBe(1);
  });
});

describe("shared history when one side is deleted", () => {
  it("stays with the project when the lead is deleted, and with the lead when the project is deleted", async () => {
    const id = await lead("History lead", { city: "Chennai" });
    await pool.query(
      "INSERT INTO app.activities(tenant_id,lead_id,kind,summary,done_at) VALUES ($1,$2,'call','Kept',now())",
      [T1, id],
    );
    const result = await convert(id);
    if (!result.ok) throw new Error("expected a conversion");
    await pool.query(
      "INSERT INTO app.activities(tenant_id,project_id,kind,summary,done_at) VALUES ($1,$2,'meeting','Project only',now())",
      [T1, result.projectId],
    );
    await pool.query("DELETE FROM app.leads WHERE id=$1", [id]);
    const left = await db.withTenant(T1, (tx) => findActivities(tx, { projectId: result.projectId }));
    expect(left.map((a) => [a.summary, a.leadId]).sort()).toEqual([
      ["Kept", null],
      ["Project only", null],
    ]);
    const [project] = await db.withTenant(T1, (tx) => findProjects(tx, { id: result.projectId }));
    expect(project?.sourceLeadId).toBeNull();

    const second = await lead("Other way round");
    await pool.query(
      "INSERT INTO app.activities(tenant_id,lead_id,kind,summary,done_at) VALUES ($1,$2,'call','Stays on the lead',now())",
      [T1, second],
    );
    const other = await convert(second);
    if (!other.ok) throw new Error("expected a conversion");
    await pool.query(
      "INSERT INTO app.activities(tenant_id,project_id,kind,summary,done_at) VALUES ($1,$2,'note','Goes with the project',now())",
      [T1, other.projectId],
    );
    await pool.query("DELETE FROM app.projects WHERE id=$1", [other.projectId]);
    const onLead = await db.withTenant(T1, (tx) => findActivities(tx, { leadId: second }));
    expect(onLead.map((a) => [a.summary, a.projectId])).toEqual([["Stays on the lead", null]]);
    expect(await count("activities", "summary='Goes with the project'", [])).toBe(0);
    await expect(
      pool.query("INSERT INTO app.activities(tenant_id,kind,done_at) VALUES ($1,'call',now())", [T1]),
    ).rejects.toThrow(/activities_on_something/);
  });
});

describe("follow-ups across leads and projects", () => {
  it("lists what is within the caller's reach: own leads, own projects, all, or none", async () => {
    const mine = await lead("Reach lead", { owner_user_id: asha }, "new");
    await pool.query(
      "INSERT INTO app.activities(tenant_id,lead_id,kind,summary,due_at,assignee_user_id) VALUES ($1,$2,'call','On my lead',now() + interval '1 hour',$3)",
      [T1, mine, asha],
    );
    const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Reach client')", [T1]);
    const project = await one(
      "INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,'Reach project',$2)",
      [T1, client],
    );
    await pool.query(
      "INSERT INTO app.activities(tenant_id,project_id,kind,summary,due_at,assignee_user_id) VALUES ($1,$2,'site_visit','On a project',now() + interval '2 hours',$3)",
      [T1, project, asha],
    );
    const summaries = async (filter: Parameters<typeof openFollowUps>[1]): Promise<string[]> =>
      (await db.withTenant(T1, (tx) => openFollowUps(tx, filter)))
        .map((f) => f.summary ?? "")
        .filter((s) => s.startsWith("On "));
    expect(await summaries({ assignee: asha, leads: "all", projects: "all" })).toEqual([
      "On my lead",
      "On a project",
    ]);
    expect(await summaries({ assignee: asha, leads: { of: asha }, projects: { of: asha } })).toEqual([
      "On my lead",
    ]);
    await pool.query("INSERT INTO app.project_members(tenant_id,project_id,user_id) VALUES ($1,$2,$3)", [
      T1,
      project,
      asha,
    ]);
    expect(await summaries({ assignee: asha, leads: "none", projects: { of: asha } })).toEqual([
      "On a project",
    ]);
    expect(await summaries({ assignee: asha, leads: { of: mani }, projects: "none" })).toEqual([]);
    expect(await summaries({ assignee: asha, leads: "none", projects: "none" })).toEqual([]);
    const row = (await db.withTenant(T1, (tx) => openFollowUps(tx, { leads: "none", projects: "all" }))).find(
      (f) => f.summary === "On a project",
    );
    expect(row).toMatchObject({ lead: null, project: { id: project, name: "Reach project" } });
  });
});
