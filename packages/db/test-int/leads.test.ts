import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { findLeads } from "../src/leads.js";
import { syncSystemRoles } from "../src/sync-roles.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let member = "";
let outsider = "";

const tenant = (id: string, slug: string) =>
  pool.query(
    "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
    [id, slug],
  );
const user = async (email: string): Promise<string> =>
  (await pool.query("INSERT INTO platform.users(email) VALUES ($1) RETURNING id", [email])).rows[0]
    .id as string;
const role = async (t: string, key: string, system: boolean): Promise<string> =>
  (
    await pool.query(
      "INSERT INTO app.roles(tenant_id,key,name,is_system) VALUES ($1,$2,$2,$3) RETURNING id",
      [t, key, system],
    )
  ).rows[0].id as string;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  await tenant(T1, `leads-a-${tag}`);
  await tenant(T2, `leads-b-${tag}`);
  member = await user(`member-${tag}@leads.example`);
  outsider = await user(`outsider-${tag}@leads.example`);
  const r1 = await role(T1, "sales_executive", true);
  const r2 = await role(T2, "sales_executive", true);
  await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
    T1,
    member,
    r1,
  ]);
  await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
    T2,
    outsider,
    r2,
  ]);
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

const insert = (cols: string, values: string, params: unknown[] = []) =>
  pool.query(`INSERT INTO app.leads(tenant_id,name,${cols}) VALUES ($1,'Test lead',${values}) RETURNING id`, [
    T1,
    ...params,
  ]);

describe("app.leads constraints", () => {
  it("accepts an owner who is a member of the tenant and refuses one from another tenant", async () => {
    await expect(insert("owner_user_id", "$2", [member])).resolves.toMatchObject({ rowCount: 1 });
    await expect(insert("owner_user_id", "$2", [outsider])).rejects.toThrow(/foreign key/);
  });

  it("stores phone numbers only in E.164 and e-mail only in lower case", async () => {
    await expect(insert("phone", "'+919884225678'")).resolves.toMatchObject({ rowCount: 1 });
    await expect(insert("phone", "'98842 25678'")).rejects.toThrow(/check constraint/);
    await expect(insert("email", "'Mixed@Example.com'")).rejects.toThrow(/check constraint/);
  });

  it("requires a currency with a budget and keeps minimum at or below maximum", async () => {
    await expect(
      insert("budget_min_minor,budget_max_minor,budget_currency", "50000000,80000000,'INR'"),
    ).resolves.toMatchObject({ rowCount: 1 });
    await expect(insert("budget_min_minor", "50000000")).rejects.toThrow(/leads_budget_currency/);
    await expect(insert("budget_min_minor,budget_max_minor,budget_currency", "9,1,'INR'")).rejects.toThrow(
      /leads_budget_order/,
    );
    await expect(insert("budget_min_minor,budget_currency", "-1,'INR'")).rejects.toThrow(/check constraint/);
  });

  it("finds a lead by any word of its name, place or phone, including Tamil and Arabic text", async () => {
    const tag = randomUUID().slice(0, 6);
    await pool.query(
      "INSERT INTO app.leads(tenant_id,name,locality,city,phone) VALUES ($1,$2,'அண்ணா நகர்','Chennai','+919884225678'),($1,$3,'الخليج التجاري','Dubai',NULL)",
      [T1, `Meena ${tag}`, `فريد ${tag}`],
    );
    const find = async (q: string): Promise<number> =>
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM app.leads WHERE tenant_id=$1 AND search @@ plainto_tsquery('simple',$2)",
          [T1, q],
        )
      ).rows[0].n as number;
    expect(await find(`meena ${tag}`)).toBe(1);
    expect(await find("அண்ணா")).toBeGreaterThanOrEqual(1);
    expect(await find(`فريد ${tag}`)).toBe(1);
    expect(await find("+919884225678")).toBeGreaterThanOrEqual(1);
    expect(await find("nobody-by-this-name")).toBe(0);
  });
});

describe("syncSystemRoles", () => {
  it("adds missing default permissions to system roles only, records an audit event, and is idempotent", async () => {
    const custom = await role(T1, "custom_sales", false);
    const before = async (roleKey: string): Promise<string[]> =>
      (
        await pool.query(
          "SELECT p.permission FROM app.role_permissions p JOIN app.roles r ON r.id=p.role_id WHERE r.tenant_id=$1 AND r.key=$2 ORDER BY 1",
          [T1, roleKey],
        )
      ).rows.map((r) => r.permission as string);
    expect(await before("sales_executive")).toEqual([]);

    expect(await syncSystemRoles(urls.owner)).toBeGreaterThanOrEqual(2); // T1 and T2 at least
    const after = await before("sales_executive");
    expect(after).toContain("leads.read");
    expect(after).toContain("leads.write");
    expect(after).not.toContain("leads.read_all");
    expect(await before("custom_sales")).toEqual([]);
    expect(custom).toMatch(/[0-9a-f-]{36}/);

    const audit = await pool.query(
      "SELECT after FROM app.audit_events WHERE tenant_id=$1 AND action='system.roles.sync' AND entity_type='role'",
      [T1],
    );
    expect(audit.rowCount).toBe(1);
    expect((audit.rows[0].after as { added: string[] }).added).toContain("leads.read");

    const again = await pool.query(
      "SELECT count(*)::int AS n FROM app.role_permissions p JOIN app.roles r ON r.id=p.role_id WHERE r.tenant_id=$1 AND r.key='sales_executive'",
      [T1],
    );
    await syncSystemRoles(urls.owner);
    const still = await pool.query(
      "SELECT count(*)::int AS n FROM app.role_permissions p JOIN app.roles r ON r.id=p.role_id WHERE r.tenant_id=$1 AND r.key='sales_executive'",
      [T1],
    );
    expect(still.rows[0].n).toBe(again.rows[0].n);
  });
});

describe("findLeads", () => {
  const T3 = randomUUID();
  let alice = "";
  let bala = "";

  beforeAll(async () => {
    const tag = randomUUID().slice(0, 6);
    await tenant(T3, `leads-c-${tag}`);
    alice = await user(`alice-${tag}@leads.example`);
    bala = await user(`bala-${tag}@leads.example`);
    await pool.query("UPDATE platform.users SET display_name='Alice A' WHERE id=$1", [alice]);
    const r = await role(T3, "sales_executive", true);
    for (const u of [alice, bala])
      await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
        T3,
        u,
        r,
      ]);
    const rows: [string, string | null, string, string, string | null, string][] = [
      ["Meena Subramanian", "+919884225678", "referral", "Anna Nagar", alice, "open"],
      ["Arun Kumar", "+919840011223", "website", "Tambaram", bala, "open"],
      ["Farid Hussain", null, "walk_in", "Kilpauk", null, "won"],
      ["Annapoorna Stores", "+914428150000", "website", "Adyar", alice, "lost"],
    ];
    let minute = 0;
    for (const [name, phone, source, locality, owner, status] of rows) {
      minute += 1;
      await pool.query(
        "INSERT INTO app.leads(tenant_id,name,phone,source,locality,city,owner_user_id,status,budget_min_minor,budget_max_minor,budget_currency,created_at) VALUES ($1,$2,$3,$4,$5,'Chennai',$6,$7,50000000,80000000,'INR', now() - make_interval(mins => $8))",
        [T3, name, phone, source, locality, owner, status, 10 - minute],
      );
    }
  });

  const names = async (filter: Parameters<typeof findLeads>[1]): Promise<string[]> =>
    (await db.withTenant(T3, (tx) => findLeads(tx, filter))).map((l) => l.name);

  it("returns newest first with the owner, and money as whole minor units", async () => {
    const all = await db.withTenant(T3, (tx) => findLeads(tx, {}));
    expect(all.map((l) => l.name)).toEqual([
      "Annapoorna Stores",
      "Farid Hussain",
      "Arun Kumar",
      "Meena Subramanian",
    ]);
    expect(all[3]).toMatchObject({
      owner: { userId: alice, name: "Alice A" },
      budgetMinMinor: 50000000,
      budgetMaxMinor: 80000000,
      budgetCurrency: "INR",
      phone: "+919884225678",
    });
    expect(all[1]?.owner).toBeNull();
  });

  it("limits a user who only sees their own leads, including lookups by id", async () => {
    expect(await names({ visibleToOwner: bala })).toEqual(["Arun Kumar"]);
    const meena = (await db.withTenant(T3, (tx) => findLeads(tx, { q: "meena" })))[0]?.id ?? "";
    expect(await names({ id: meena, visibleToOwner: bala })).toEqual([]);
    expect(await names({ id: meena, visibleToOwner: alice })).toEqual(["Meena Subramanian"]);
  });

  it("matches word prefixes across name and place, and any run of phone digits", async () => {
    expect(await names({ q: "ann" })).toEqual(["Annapoorna Stores", "Meena Subramanian"]); // Annapoorna, Anna Nagar
    expect(await names({ q: "anna nag" })).toEqual(["Meena Subramanian"]);
    expect(await names({ q: "98842" })).toEqual(["Meena Subramanian"]);
    expect(await names({ q: "2815 0000" })).toEqual(["Annapoorna Stores"]);
    expect(await names({ q: "'; DROP TABLE app.leads; --" })).toEqual([]);
    expect(await names({ q: "&|!" })).toEqual([]);
  });

  it("filters by status, source and owner, and pages with a cursor", async () => {
    expect(await names({ status: "won" })).toEqual(["Farid Hussain"]);
    expect(await names({ source: "website" })).toEqual(["Annapoorna Stores", "Arun Kumar"]);
    expect(await names({ owner: "unassigned" })).toEqual(["Farid Hussain"]);
    expect(await names({ owner: alice, status: "open" })).toEqual(["Meena Subramanian"]);
    const first = await db.withTenant(T3, (tx) => findLeads(tx, { limit: 2 }));
    const last = first[1];
    expect(first).toHaveLength(2);
    expect(
      await names({ limit: 2, cursor: { at: last?.createdAt ?? new Date(), id: last?.id ?? "" } }),
    ).toEqual(["Arun Kumar", "Meena Subramanian"]);
  });

  it("shows nothing from another tenant", async () => {
    expect((await db.withTenant(T2, (tx) => findLeads(tx, { q: "meena" }))).length).toBe(0);
  });
});
