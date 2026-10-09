import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { findLeads } from "../src/leads.js";
import { getPipeline, leadStageHistory, moveLead } from "../src/pipeline.js";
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
    await pool.query("SELECT app.create_default_pipeline($1)", [T3]);
    let minute = 0;
    for (const [name, phone, source, locality, owner, status] of rows) {
      minute += 1;
      // The status column follows the stage (trigger), so the stage is what a test sets.
      await pool.query(
        `INSERT INTO app.leads(tenant_id,name,phone,source,locality,city,owner_user_id,stage_id,budget_min_minor,budget_max_minor,budget_currency,created_at)
         SELECT $1,$2,$3,$4,$5,'Chennai',$6,s.id,50000000,80000000,'INR', now() - make_interval(mins => $8)
           FROM app.pipeline_stages s WHERE s.tenant_id=$1 AND s.key=$7`,
        [T3, name, phone, source, locality, owner, status === "open" ? "new" : status, 10 - minute],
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

describe("pipeline", () => {
  const T4 = randomUUID();
  let mover = "";
  let lead = "";
  const stageId = async (key: string): Promise<string> =>
    (await pool.query("SELECT id FROM app.pipeline_stages WHERE tenant_id=$1 AND key=$2", [T4, key])).rows[0]
      .id as string;

  beforeAll(async () => {
    const tag = randomUUID().slice(0, 6);
    await tenant(T4, `pipe-${tag}`);
    mover = await user(`mover-${tag}@leads.example`);
    const r = await role(T4, "sales_manager", true);
    await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
      T4,
      mover,
      r,
    ]);
  });

  it("gives a tenant the PRD stages and starter lost reasons the first time it is read, once", async () => {
    const first = await db.withTenant(T4, (tx) => getPipeline(tx, T4));
    expect(first.stages.map((s) => [s.key, s.kind])).toEqual([
      ["new", "open"],
      ["contacted", "open"],
      ["site_visit_scheduled", "open"],
      ["site_visit_done", "open"],
      ["design_shared", "open"],
      ["quote_sent", "open"],
      ["negotiation", "open"],
      ["won", "won"],
      ["lost", "lost"],
    ]);
    expect(first.lostReasons.map((r) => r.key)).toEqual([
      "price",
      "chose_another_firm",
      "postponed",
      "no_response",
      "outside_service_area",
      "other",
    ]);
    const again = await db.withTenant(T4, (tx) => getPipeline(tx, T4));
    expect(again.stages.map((s) => s.id)).toEqual(first.stages.map((s) => s.id));
  });

  it("starts a new lead in the first open stage and keeps status in step with the stage", async () => {
    lead = (
      await pool.query(
        "INSERT INTO app.leads(tenant_id,name,owner_user_id,status) VALUES ($1,'Stage Test',$2,'won') RETURNING id",
        [T4, mover],
      )
    ).rows[0].id as string;
    const [row] = await db.withTenant(T4, (tx) => findLeads(tx, { id: lead }));
    expect(row).toMatchObject({ status: "open", stage: { key: "new", kind: "open" }, lostReason: null });
  });

  it("moves a lead, records who moved it, and requires an active reason for a lost stage", async () => {
    const move = (toStageId: string, lostReasonId?: string | null) =>
      db.withTenant(T4, (tx) =>
        moveLead(tx, { leadId: lead, toStageId, lostReasonId: lostReasonId ?? null, userId: mover }),
      );
    expect(await move(await stageId("contacted"))).toBe("moved");
    expect(await move(await stageId("contacted"))).toBe("unchanged");
    expect(await move(randomUUID())).toBe("unknown_stage");
    expect(await move(await stageId("lost"))).toBe("lost_reason_required");
    expect(await move(await stageId("lost"), randomUUID())).toBe("unknown_lost_reason");
    const price = (
      await pool.query("SELECT id FROM app.lost_reasons WHERE tenant_id=$1 AND key='price'", [T4])
    ).rows[0].id as string;
    expect(await move(await stageId("lost"), price)).toBe("moved");
    let [row] = await db.withTenant(T4, (tx) => findLeads(tx, { id: lead }));
    expect(row).toMatchObject({ status: "lost", stage: { key: "lost" }, lostReason: { key: "price" } });

    await pool.query("UPDATE app.lost_reasons SET active=false WHERE id=$1", [price]);
    expect(await move(await stageId("lost"), price)).toBe("unknown_lost_reason");
    expect(await move(await stageId("won"))).toBe("moved");
    [row] = await db.withTenant(T4, (tx) => findLeads(tx, { id: lead }));
    expect(row).toMatchObject({ status: "won", stage: { key: "won" }, lostReason: null }); // the reason does not linger

    const history = await db.withTenant(T4, (tx) => leadStageHistory(tx, lead));
    expect(history.map((h) => [h.from?.key ?? null, h.to.key, h.lostReason?.key ?? null])).toEqual([
      ["lost", "won", null],
      ["contacted", "lost", "price"],
      ["new", "contacted", null],
    ]);
    expect(history.every((h) => h.by?.email.startsWith("mover-"))).toBe(true);
  });

  it("counts leads per stage, for everyone or for one owner, and filters leads by stage", async () => {
    await pool.query("INSERT INTO app.leads(tenant_id,name) VALUES ($1,'Unowned one'),($1,'Unowned two')", [
      T4,
    ]);
    const count = async (owner?: string): Promise<Record<string, number>> =>
      Object.fromEntries(
        (await db.withTenant(T4, (tx) => getPipeline(tx, T4, owner))).stages
          .filter((s) => s.leads > 0)
          .map((s) => [s.key, s.leads]),
      );
    expect(await count()).toEqual({ new: 2, won: 1 });
    expect(await count(mover)).toEqual({ won: 1 });
    const inNew = await db.withTenant(T4, async (tx) => findLeads(tx, { stageId: await stageId("new") }));
    expect(inNew.map((l) => l.name).sort()).toEqual(["Unowned one", "Unowned two"]);
  });

  it("refuses a stage from another tenant on a lead", async () => {
    const foreign = (await pool.query("SELECT id FROM app.pipeline_stages WHERE tenant_id=$1 LIMIT 1", [T1]))
      .rows[0]?.id as string;
    await expect(pool.query("UPDATE app.leads SET stage_id=$2 WHERE id=$1", [lead, foreign])).rejects.toThrow(
      /no rows|foreign key/,
    );
  });
});
