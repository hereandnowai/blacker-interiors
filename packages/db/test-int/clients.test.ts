import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { clientContacts, clientProperties, findClients, setPrimaryContact } from "../src/clients.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let asha = "";
let ravi = "";
let outsider = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;
const client = (tenant: string, name: string, over: Record<string, unknown> = {}): Promise<string> => {
  const cols = Object.keys(over);
  return one(
    `INSERT INTO app.clients(tenant_id,name${cols.map((c) => `,${c}`).join("")}) VALUES ($1,$2${cols.map((_, i) => `,$${String(i + 3)}`).join("")})`,
    [tenant, name, ...Object.values(over)],
  );
};
const insert = (table: string, cols: string, values: string, params: unknown[]) =>
  pool.query(`INSERT INTO app.${table}(tenant_id,${cols}) VALUES ($1,${values}) RETURNING id`, [
    T1,
    ...params,
  ]);

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `cli-a-${tag}`],
    [T2, `cli-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
  const user = (name: string): Promise<string> =>
    one("INSERT INTO platform.users(email,display_name) VALUES ($1,$2)", [
      `${name.toLowerCase()}-${tag}@cli.example`,
      name,
    ]);
  asha = await user("Asha");
  ravi = await user("Ravi");
  outsider = await user("Omar");
  const r1 = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales')", [T1]);
  const r2 = await one("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales')", [T2]);
  for (const [tenant, userId, role] of [
    [T1, asha, r1],
    [T1, ravi, r1],
    [T2, outsider, r2],
  ] as const) {
    await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
      tenant,
      userId,
      role,
    ]);
  }
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("clients, contacts and properties: constraints", () => {
  it("keeps a client's kind, phone, e-mail and owner honest", async () => {
    await expect(
      client(T1, "Kumar Constructions", { kind: "company", owner_user_id: asha }),
    ).resolves.toMatch(/[0-9a-f-]{36}/);
    await expect(client(T1, "X", { kind: "charity" })).rejects.toThrow(/check constraint/);
    await expect(client(T1, "   ")).rejects.toThrow(/check constraint/);
    await expect(client(T1, "X", { phone: "98842 25678" })).rejects.toThrow(/check constraint/);
    await expect(client(T1, "X", { email: "Mixed@Example.com" })).rejects.toThrow(/check constraint/);
    await expect(client(T1, "X", { owner_user_id: outsider })).rejects.toThrow(/foreign key/);
  });

  it("allows one main contact per client and keeps contacts with their client", async () => {
    const id = await client(T1, "Contacts Co");
    await insert("contacts", "client_id,name,is_primary", "$2,'First',true", [id]);
    await insert("contacts", "client_id,name", "$2,'Second'", [id]);
    await expect(insert("contacts", "client_id,name,is_primary", "$2,'Third',true", [id])).rejects.toThrow(
      /contacts_one_primary/,
    );
    const other = await client(T2, "Other workspace");
    await expect(insert("contacts", "client_id,name", "$2,'Cross'", [other])).rejects.toThrow(/foreign key/);
    await pool.query("DELETE FROM app.clients WHERE id=$1", [id]);
    expect((await pool.query("SELECT 1 FROM app.contacts WHERE client_id=$1", [id])).rowCount).toBe(0);
  });

  it("needs a property to say where or what it is, with both coordinates or neither", async () => {
    const id = await client(T1, "Property owner");
    await expect(
      insert("properties", "client_id,label", "$2,'Anna Nagar flat'", [id]),
    ).resolves.toMatchObject({
      rowCount: 1,
    });
    await expect(
      insert("properties", "client_id,city,latitude,longitude,country", "$2,'Chennai',13.085,80.2101,'IN'", [
        id,
      ]),
    ).resolves.toMatchObject({ rowCount: 1 });
    await expect(insert("properties", "client_id,notes", "$2,'nothing else'", [id])).rejects.toThrow(
      /properties_not_empty/,
    );
    await expect(insert("properties", "client_id,label,latitude", "$2,'Half',13.08", [id])).rejects.toThrow(
      /properties_coordinates/,
    );
    await expect(insert("properties", "client_id,label,country", "$2,'Bad','India'", [id])).rejects.toThrow();
    await expect(
      insert("properties", "client_id,label,property_type", "$2,'Bad','castle'", [id]),
    ).rejects.toThrow(/check constraint/);
  });

  it("lets a lead be deleted without losing the client that came from it", async () => {
    const lead = await one("INSERT INTO app.leads(tenant_id,name) VALUES ($1,'Converted lead')", [T1]);
    const id = await client(T1, "From a lead", { source_lead_id: lead });
    await pool.query("DELETE FROM app.leads WHERE id=$1", [lead]);
    const row = await pool.query("SELECT source_lead_id FROM app.clients WHERE id=$1", [id]);
    expect(row.rows).toEqual([{ source_lead_id: null }]);
    const foreign = await one("INSERT INTO app.leads(tenant_id,name) VALUES ($1,'Other tenant lead')", [T2]);
    await expect(client(T1, "Cross", { source_lead_id: foreign })).rejects.toThrow(/foreign key/);
  });
});

describe("findClients and friends", () => {
  let meena = "";
  let kumar = "";

  beforeAll(async () => {
    meena = await client(T1, "Meena Subramanian", {
      phone: "+919884225678",
      email: "meena@example.com",
      owner_user_id: asha,
      notes: "Prefers calls after 6",
    });
    kumar = await client(T1, "Kumar Hospitality Pvt Ltd", { kind: "company", owner_user_id: ravi });
    await client(T2, "Meena in another workspace", { phone: "+919884225678" });
    await insert("contacts", "client_id,name,role,phone", "$2,'Suresh Kumar','Director','+919811100001'", [
      kumar,
    ]);
    await insert("contacts", "client_id,name,role,is_primary", "$2,'Latha R','Facilities manager',true", [
      kumar,
    ]);
    await insert(
      "properties",
      "client_id,label,property_type,city",
      "$2,'Hotel, OMR','hospitality','Chennai'",
      [kumar],
    );
    await insert(
      "properties",
      "client_id,address_line1,locality,city,region,postal_code,country,latitude,longitude,configuration",
      "$2,'12 Lake View Road','Anna Nagar','Chennai','Tamil Nadu','600040','IN',13.085001,80.210199,'3BHK'",
      [meena],
    );
  });

  it("lists clients newest first with their owner and counts, searched by name, phone or e-mail", async () => {
    const all = await db.withTenant(T1, (tx) => findClients(tx, {}));
    expect(all.map((c) => c.createdAt.getTime())).toEqual(
      [...all.map((c) => c.createdAt.getTime())].sort((a, b) => b - a),
    );
    const find = async (q: string): Promise<string[]> =>
      (await db.withTenant(T1, (tx) => findClients(tx, { q }))).map((c) => c.name);
    expect(await find("meena sub")).toEqual(["Meena Subramanian"]);
    expect(await find("98842")).toEqual(["Meena Subramanian"]);
    expect(await find("meena@example.com")).toEqual(["Meena Subramanian"]);
    expect(await find("hospitality")).toEqual(["Kumar Hospitality Pvt Ltd"]);
    expect(await find("nobody-by-this-name")).toEqual([]);
    const [company] = await db.withTenant(T1, (tx) => findClients(tx, { id: kumar }));
    expect(company).toMatchObject({
      kind: "company",
      owner: { userId: ravi, name: "Ravi" },
      contacts: 2,
      properties: 1,
      sourceLeadId: null,
    });
    expect(
      (await db.withTenant(T1, (tx) => findClients(tx, { kind: "company" }))).every(
        (c) => c.kind === "company",
      ),
    ).toBe(true);
  });

  it("limits someone who only sees their own clients, pages with a cursor, and stays inside the tenant", async () => {
    const mine = await db.withTenant(T1, (tx) => findClients(tx, { visibleToOwner: asha }));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((c) => c.owner?.userId === asha)).toBe(true);
    expect(await db.withTenant(T1, (tx) => findClients(tx, { id: kumar, visibleToOwner: asha }))).toEqual([]);

    const first = await db.withTenant(T1, (tx) => findClients(tx, { limit: 2 }));
    const last = first.at(-1);
    const next = await db.withTenant(T1, (tx) =>
      findClients(tx, { limit: 2, ...(last ? { cursor: { at: last.createdAtExact, id: last.id } } : {}) }),
    );
    expect(next.some((c) => first.some((f) => f.id === c.id))).toBe(false);
    const other = await db.withTenant(T2, (tx) => findClients(tx, {}));
    expect(other.map((c) => c.name).sort()).toEqual(["Meena in another workspace", "Other workspace"]);
    expect(await db.withTenant(T2, (tx) => findClients(tx, { id: meena }))).toEqual([]);
  });

  it("returns a client's contacts with the main one first, and its properties with plain coordinates", async () => {
    const contacts = await db.withTenant(T1, (tx) => clientContacts(tx, kumar));
    expect(contacts.map((c) => [c.name, c.isPrimary, c.role])).toEqual([
      ["Latha R", true, "Facilities manager"],
      ["Suresh Kumar", false, "Director"],
    ]);
    const [home] = await db.withTenant(T1, (tx) => clientProperties(tx, { clientId: meena }));
    expect(home).toMatchObject({
      addressLine1: "12 Lake View Road",
      locality: "Anna Nagar",
      city: "Chennai",
      region: "Tamil Nadu",
      postalCode: "600040",
      country: "IN",
      configuration: "3BHK",
      latitude: 13.085001,
      longitude: 80.210199,
    });
    expect(await db.withTenant(T1, (tx) => clientProperties(tx, { id: home?.id ?? "" }))).toHaveLength(1);
    expect(await db.withTenant(T2, (tx) => clientContacts(tx, kumar))).toEqual([]);
    expect(await db.withTenant(T2, (tx) => clientProperties(tx, { clientId: meena }))).toEqual([]);
    await expect(db.withTenant(T1, (tx) => clientProperties(tx, {}))).rejects.toThrow(
      /client id or a property id/,
    );
  });

  it("moves the main contact from one person to another, or to nobody", async () => {
    const before = await db.withTenant(T1, (tx) => clientContacts(tx, kumar));
    const suresh = before.find((c) => c.name === "Suresh Kumar")?.id ?? "";
    await db.withTenant(T1, (tx) => setPrimaryContact(tx, kumar, suresh));
    const after = await db.withTenant(T1, (tx) => clientContacts(tx, kumar));
    expect(after.map((c) => [c.name, c.isPrimary])).toEqual([
      ["Suresh Kumar", true],
      ["Latha R", false],
    ]);
    await db.withTenant(T1, (tx) => setPrimaryContact(tx, kumar, null));
    expect((await db.withTenant(T1, (tx) => clientContacts(tx, kumar))).some((c) => c.isPrimary)).toBe(false);
  });
});
