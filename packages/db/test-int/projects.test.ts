import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { findProjects, isProjectMember, projectMembers, setProjectAreas } from "../src/projects.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID(); // India: areas in sq.ft
const T2 = randomUUID(); // UAE: areas in sq.m
let asha = "";
let ravi = "";
let client1 = "";
let property1 = "";
let client2 = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const project = (tenant: string, name: string, clientId: string, over: Record<string, unknown> = {}) => {
  const cols = Object.keys(over);
  return one(
    `INSERT INTO app.projects(tenant_id,name,client_id${cols.map((c) => `,${c}`).join("")}) VALUES ($1,$2,$3${cols.map((_, i) => `,$${String(i + 4)}`).join("")})`,
    [tenant, name, clientId, ...Object.values(over)],
  );
};
const stored = async (id: string): Promise<Record<string, unknown>> =>
  (await pool.query("SELECT * FROM app.projects WHERE id=$1", [id])).rows[0] as Record<string, unknown>;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug, region, currency, unit] of [
    [T1, `prj-a-${tag}`, "IN", "INR", "sqft"],
    [T2, `prj-b-${tag}`, "AE", "AED", "sqm"],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,$3,$4,'en','mm',$5,'Asia/Kolkata')",
      [id, slug, region, currency, unit],
    );
  }
  const user = (name: string): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name) VALUES ($1,$2)", [
      `${name.toLowerCase()}-${tag}@prj.example`,
      name,
    ]);
  asha = await user("Asha");
  ravi = await user("Ravi");
  const role = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales')", [T1]);
  for (const u of [asha, ravi])
    await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
      T1,
      u,
      role,
    ]);
  client1 = await one(
    "INSERT INTO app.clients(tenant_id,name,phone) VALUES ($1,'Meena Subramanian','+919884225678')",
    [T1],
  );
  property1 = await one(
    "INSERT INTO app.properties(tenant_id,client_id,label,property_type,configuration,address_line1,locality,city,latitude,longitude) VALUES ($1,$2,'Anna Nagar flat','apartment','3BHK','12 Lake View Road','Anna Nagar','Chennai',13.085,80.2101)",
    [T1, client1],
  );
  client2 = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Noor Al Hashimi')", [T2]);
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("app.projects constraints", () => {
  it("needs a client of the same tenant and a property of that client", async () => {
    await expect(project(T1, "Flat interiors", client1, { property_id: property1 })).resolves.toMatch(
      /[0-9a-f-]{36}/,
    );
    await expect(project(T1, "Wrong tenant client", client2)).rejects.toThrow(/foreign key/);
    const other = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Someone else')", [T1]);
    await expect(project(T1, "Someone else's flat", other, { property_id: property1 })).rejects.toThrow(
      /does not belong to the client/,
    );
  });

  it("keeps status, styles and the budget band honest", async () => {
    await expect(project(T1, "X", client1, { status: "paused" })).rejects.toThrow(/check constraint/);
    await expect(project(T1, "X", client1, { style_preferences: ["modern", "baroque"] })).rejects.toThrow(
      /check constraint/,
    );
    await expect(
      project(T1, "Styled", client1, { style_preferences: ["modern", "indian_contemporary"] }),
    ).resolves.toMatch(/[0-9a-f-]{36}/);
    await expect(project(T1, "X", client1, { budget_max_minor: 100 })).rejects.toThrow(
      /projects_budget_currency/,
    );
    await expect(
      project(T1, "X", client1, { budget_min_minor: 9, budget_max_minor: 1, budget_currency: "INR" }),
    ).rejects.toThrow(/projects_budget_order/);
    await expect(project(T1, "X", client1, { carpet_area_mm2: -1 })).rejects.toThrow(/check constraint/);
  });

  it("lets one lead become one project only, and survives the lead being deleted", async () => {
    const lead = await one("INSERT INTO app.leads(tenant_id,name) VALUES ($1,'Converted')", [T1]);
    const id = await project(T1, "From a lead", client1, { source_lead_id: lead });
    await expect(project(T1, "Second from the same lead", client1, { source_lead_id: lead })).rejects.toThrow(
      /projects_one_per_lead/,
    );
    await pool.query("DELETE FROM app.leads WHERE id=$1", [lead]);
    expect((await stored(id)).source_lead_id).toBeNull();
  });

  it("protects a client and a property that have projects, and takes the team with the project", async () => {
    const c = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Busy client')", [T1]);
    const p = await one("INSERT INTO app.properties(tenant_id,client_id,label) VALUES ($1,$2,'Office')", [
      T1,
      c,
    ]);
    const id = await project(T1, "Office fit-out", c, { property_id: p });
    await pool.query(
      "INSERT INTO app.project_members(tenant_id,project_id,user_id,role) VALUES ($1,$2,$3,'lead')",
      [T1, id, asha],
    );
    await expect(pool.query("DELETE FROM app.clients WHERE id=$1", [c])).rejects.toThrow(/foreign key/);
    await expect(pool.query("DELETE FROM app.properties WHERE id=$1", [p])).rejects.toThrow(/foreign key/);
    await expect(
      pool.query("INSERT INTO app.project_members(tenant_id,project_id,user_id) VALUES ($1,$2,$3)", [
        T1,
        id,
        asha,
      ]),
    ).rejects.toThrow(/duplicate key/);
    await pool.query("DELETE FROM app.projects WHERE id=$1", [id]);
    expect((await pool.query("SELECT 1 FROM app.project_members WHERE project_id=$1", [id])).rowCount).toBe(
      0,
    );
    await expect(pool.query("DELETE FROM app.clients WHERE id=$1", [c])).resolves.toMatchObject({
      rowCount: 1,
    });
  });
});

describe("areas", () => {
  it("stores square millimetres and gives back exactly what was typed, in the workspace's unit", async () => {
    const sqft = await project(T1, "Area in sq.ft", client1);
    await db.withTenant(T1, (tx) => setProjectAreas(tx, sqft, { carpetArea: "1250.5", builtUpArea: "1400" }));
    // 1 sq.ft is 92,903.04 mm2 exactly.
    expect(await stored(sqft)).toMatchObject({
      carpet_area_mm2: "116175251.520",
      built_up_area_mm2: "130064256.000",
    });
    const [row] = await db.withTenant(T1, (tx) => findProjects(tx, { id: sqft }));
    expect([row?.carpetArea, row?.builtUpArea, row?.areaUnit]).toEqual(["1250.5", "1400", "sqft"]);

    const sqm = await project(T2, "Area in sq.m", client2);
    await db.withTenant(T2, (tx) => setProjectAreas(tx, sqm, { carpetArea: "116.18" }));
    expect((await stored(sqm)).carpet_area_mm2).toBe("116180000.000");
    const [uae] = await db.withTenant(T2, (tx) => findProjects(tx, { id: sqm }));
    expect([uae?.carpetArea, uae?.builtUpArea, uae?.areaUnit]).toEqual(["116.18", null, "sqm"]);
  });

  it("leaves an area alone when not mentioned, clears it with null, and refuses anything but a plain number", async () => {
    const id = await project(T1, "Area edits", client1);
    await db.withTenant(T1, (tx) => setProjectAreas(tx, id, { carpetArea: "900", builtUpArea: "1000" }));
    await db.withTenant(T1, (tx) => setProjectAreas(tx, id, { builtUpArea: null }));
    const [row] = await db.withTenant(T1, (tx) => findProjects(tx, { id }));
    expect([row?.carpetArea, row?.builtUpArea]).toEqual(["900", null]);
    for (const bad of ["1,250", "-5", "12e3", "abc", "1.2345", ""])
      await expect(db.withTenant(T1, (tx) => setProjectAreas(tx, id, { carpetArea: bad }))).rejects.toThrow(
        /plain decimal/,
      );
  });
});

describe("findProjects and the team", () => {
  let flat = "";
  let villa = "";

  beforeAll(async () => {
    flat = await project(T1, "Anna Nagar flat interiors", client1, {
      property_id: property1,
      status: "design",
      budget_min_minor: 150_000_000,
      budget_max_minor: 250_000_000,
      budget_currency: "INR",
      style_preferences: ["modern", "minimal"],
      scope: "Kitchen, three wardrobes, false ceiling in the living room",
    });
    villa = await project(T1, "ECR villa", client1);
    await pool.query(
      "INSERT INTO app.project_members(tenant_id,project_id,user_id,role) VALUES ($1,$2,$3,'member'),($1,$2,$4,'lead'),($1,$5,$4,'member')",
      [T1, flat, asha, ravi, villa],
    );
  });

  it("returns a project with its client, property, budget, styles and team size", async () => {
    const [row] = await db.withTenant(T1, (tx) => findProjects(tx, { id: flat }));
    expect(row).toMatchObject({
      name: "Anna Nagar flat interiors",
      status: "design",
      client: { id: client1, name: "Meena Subramanian", kind: "individual", phone: "+919884225678" },
      property: {
        id: property1,
        label: "Anna Nagar flat",
        propertyType: "apartment",
        configuration: "3BHK",
        addressLine1: "12 Lake View Road",
        city: "Chennai",
        latitude: 13.085,
        longitude: 80.2101,
      },
      budgetMinMinor: 150_000_000,
      budgetMaxMinor: 250_000_000,
      budgetCurrency: "INR",
      stylePreferences: ["modern", "minimal"],
      scope: "Kitchen, three wardrobes, false ceiling in the living room",
      sourceLeadId: null,
      members: 2,
    });
    const [bare] = await db.withTenant(T1, (tx) => findProjects(tx, { id: villa }));
    expect(bare).toMatchObject({
      property: null,
      carpetArea: null,
      budgetCurrency: null,
      stylePreferences: [],
    });
  });

  it("finds projects by their name or their client's, by status and by client, newest first", async () => {
    const names = async (filter: Parameters<typeof findProjects>[1]): Promise<string[]> =>
      (await db.withTenant(T1, (tx) => findProjects(tx, filter))).map((p) => p.name);
    expect(await names({ q: "anna nag" })).toEqual(["Anna Nagar flat interiors"]);
    expect(await names({ q: "meena" })).toContain("ECR villa"); // by the client's name
    expect(await names({ status: "design" })).toEqual(["Anna Nagar flat interiors"]);
    expect((await names({ clientId: client1 })).length).toBeGreaterThanOrEqual(2);
    expect(await names({ q: "nobody-by-this-name" })).toEqual([]);
    const all = await db.withTenant(T1, (tx) => findProjects(tx, {}));
    expect(all.map((p) => p.createdAt.getTime())).toEqual(
      [...all.map((p) => p.createdAt.getTime())].sort((a, b) => b - a),
    );
  });

  it("shows someone who is not a manager only the projects they are on, and nothing across tenants", async () => {
    const mine = async (userId: string): Promise<string[]> =>
      (await db.withTenant(T1, (tx) => findProjects(tx, { memberUserId: userId }))).map((p) => p.name).sort();
    expect(await mine(asha)).toEqual(["Anna Nagar flat interiors"]);
    expect(await mine(ravi)).toEqual(["Anna Nagar flat interiors", "ECR villa"]);
    expect(await db.withTenant(T1, (tx) => findProjects(tx, { id: villa, memberUserId: asha }))).toEqual([]);
    expect(await db.withTenant(T1, (tx) => isProjectMember(tx, flat, asha))).toBe(true);
    expect(await db.withTenant(T1, (tx) => isProjectMember(tx, villa, asha))).toBe(false);
    expect(await db.withTenant(T2, (tx) => findProjects(tx, { id: flat }))).toEqual([]);
    expect(await db.withTenant(T2, (tx) => projectMembers(tx, flat))).toEqual([]);
  });

  it("lists the team with the lead first", async () => {
    const team = await db.withTenant(T1, (tx) => projectMembers(tx, flat));
    expect(team.map((m) => [m.name, m.role])).toEqual([
      ["Ravi", "lead"],
      ["Asha", "member"],
    ]);
  });
});
