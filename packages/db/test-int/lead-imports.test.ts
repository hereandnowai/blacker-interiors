import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveAssignment } from "../src/assignment.js";
import { createDb } from "../src/client.js";
import {
  createLeadImport,
  leadImportRows,
  listLeadImports,
  queueLeadImport,
  runLeadImport,
  type ImportedLead,
  type LeadImportRow,
} from "../src/lead-imports.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let asha = "";

const lead = (name: string, over: Partial<ImportedLead> = {}): ImportedLead => ({
  name,
  phone: null,
  email: null,
  source: "csv_import",
  propertyType: null,
  configuration: null,
  locality: null,
  city: null,
  budgetMinMinor: null,
  budgetMaxMinor: null,
  notes: null,
  ...over,
});
const good = (line: number, name: string, over: Partial<ImportedLead> = {}): LeadImportRow => ({
  line,
  lead: lead(name, over),
  errors: [],
});
const bad = (line: number, errors: string[]): LeadImportRow => ({
  line,
  lead: null,
  errors,
  raw: { Name: "", Phone: "12345" },
});
const create = (rows: LeadImportRow[], tenantId = T1, filename = "leads.csv"): Promise<string> =>
  db.withTenant(tenantId, (tx) =>
    createLeadImport(tx, { tenantId, filename, rows, ignoredColumns: ["S.No"], userId: asha }),
  );
const summary = async (id: string, tenantId = T1) =>
  (await db.withTenant(tenantId, (tx) => listLeadImports(tx, id)))[0];
const leadsNamed = async (prefix: string): Promise<Record<string, unknown>[]> =>
  (
    await pool.query(
      "SELECT name, source, owner_user_id, created_by, status, budget_currency, first_response_due_at FROM app.leads WHERE tenant_id=$1 AND name LIKE $2 ORDER BY name",
      [T1, `${prefix}%`],
    )
  ).rows as Record<string, unknown>[];

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `imp-a-${tag}`],
    [T2, `imp-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','mm','sqm','Asia/Kolkata')",
      [id, slug],
    );
  }
  asha = (
    await pool.query("INSERT INTO platform.users(email,display_name) VALUES ($1,'Asha') RETURNING id", [
      `asha-${tag}@imp.example`,
    ])
  ).rows[0].id as string;
  const role = (
    await pool.query("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,'sales','Sales') RETURNING id", [
      T1,
    ])
  ).rows[0].id as string;
  await pool.query(
    "INSERT INTO app.role_permissions(tenant_id,role_id,permission) VALUES ($1,$2,'leads.read')",
    [T1, role],
  );
  await pool.query("INSERT INTO app.memberships(tenant_id,user_id,role_id) VALUES ($1,$2,$3)", [
    T1,
    asha,
    role,
  ]);
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("lead imports", () => {
  it("stores a checked file as a preview with its counts, first rows and rows with errors", async () => {
    const id = await create([
      good(2, "Preview A", { phone: "+919884225678" }),
      bad(3, ["name_required", "phone_invalid"]),
      good(4, "Preview B"),
      bad(6, ["email_invalid"]),
    ]);
    expect(await summary(id)).toMatchObject({
      filename: "leads.csv",
      status: "preview",
      totalRows: 4,
      validRows: 2,
      processedRows: 0,
      createdCount: 0,
      ignoredColumns: ["S.No"],
      by: { name: "Asha" },
      finishedAt: null,
    });
    const rows = await db.withTenant(T1, (tx) => leadImportRows(tx, id, { preview: 3, errors: 1 }));
    expect(rows.preview.map((r) => r.line)).toEqual([2, 3, 4]);
    expect(rows.errors).toEqual([bad(3, ["name_required", "phone_invalid"])]);
    // Nothing is created by a preview, and another tenant sees nothing of it.
    expect(await leadsNamed("Preview")).toEqual([]);
    expect(await summary(id, T2)).toBeUndefined();
    expect(await db.withTenant(T2, (tx) => leadImportRows(tx, id, { preview: 5, errors: 5 }))).toEqual({
      preview: [],
      errors: [],
    });
  });

  it("only queues a preview that has something to import, once", async () => {
    const empty = await create([bad(2, ["name_required"])]);
    expect(await db.withTenant(T1, (tx) => queueLeadImport(tx, empty))).toBe(false);
    const id = await create([good(2, "Queue A")]);
    expect(await db.withTenant(T2, (tx) => queueLeadImport(tx, id))).toBe(false);
    expect(await db.withTenant(T1, (tx) => queueLeadImport(tx, id))).toBe(true);
    expect(await db.withTenant(T1, (tx) => queueLeadImport(tx, id))).toBe(false);
    expect((await summary(id))?.status).toBe("queued");
  });

  it("does nothing for an import that was not queued", async () => {
    const id = await create([good(2, "Never queued")]);
    expect(await runLeadImport(db, { tenantId: T1, importId: id })).toEqual({
      status: "preview",
      createdCount: 0,
    });
    expect(await runLeadImport(db, { tenantId: T1, importId: randomUUID() })).toEqual({
      status: "not_found",
      createdCount: 0,
    });
    expect(await leadsNamed("Never queued")).toEqual([]);
  });

  it("creates the valid rows in batches, assigned by the rules, and finishes with an audit event", async () => {
    await db.withTenant(T1, (tx) =>
      saveAssignment(tx, { tenantId: T1, settings: { rules: [], roundRobin: [asha] }, userId: null }),
    );
    const id = await create([
      good(2, "Batch 1", { source: "referral", budgetMaxMinor: 250_000_000, city: "Chennai" }),
      bad(3, ["phone_invalid"]),
      good(4, "Batch 2"),
      good(5, "Batch 3"),
      bad(6, ["name_required"]),
      good(7, "Batch 4"),
      good(8, "Batch 5"),
    ]);
    await db.withTenant(T1, (tx) => queueLeadImport(tx, id));
    expect(await runLeadImport(db, { tenantId: T1, importId: id, batchSize: 3 })).toEqual({
      status: "done",
      createdCount: 5,
    });
    const leads = await leadsNamed("Batch");
    expect(leads.map((l) => l.name)).toEqual(["Batch 1", "Batch 2", "Batch 3", "Batch 4", "Batch 5"]);
    expect(leads[0]).toMatchObject({
      source: "referral",
      owner_user_id: asha,
      created_by: asha,
      status: "open",
      budget_currency: "INR",
      first_response_due_at: null, // an old enquiry, not a new one
    });
    expect(leads[1]).toMatchObject({ source: "csv_import", budget_currency: null });
    expect(await summary(id)).toMatchObject({
      status: "done",
      processedRows: 7,
      createdCount: 5,
      failure: null,
    });
    expect((await summary(id))?.finishedAt).not.toBeNull();
    // Running it again creates nothing more.
    expect(await runLeadImport(db, { tenantId: T1, importId: id })).toEqual({
      status: "done",
      createdCount: 5,
    });
    expect(await leadsNamed("Batch")).toHaveLength(5);
    const audit = await pool.query(
      "SELECT action, actor_kind, after FROM app.audit_events WHERE entity_type='lead_import' AND entity_id=$1",
      [id],
    );
    expect(audit.rows).toEqual([
      { action: "system.lead_import.done", actor_kind: "system", after: { created: 5, rows: 7 } },
    ]);
  });

  it("keeps what was committed when a batch fails, says why, and continues from there on the next run", async () => {
    // The third row cannot be saved (the database refuses a phone that is not in E.164), as if a check had been missed.
    const id = await create([
      good(2, "Resume 1"),
      good(3, "Resume 2"),
      good(4, "Resume 3", { phone: "98842 25678" }),
      good(5, "Resume 4"),
    ]);
    await db.withTenant(T1, (tx) => queueLeadImport(tx, id));
    await expect(runLeadImport(db, { tenantId: T1, importId: id, batchSize: 2 })).rejects.toThrow();
    expect(await summary(id)).toMatchObject({ status: "running", processedRows: 2, createdCount: 2 });
    expect((await summary(id))?.failure).toBeTruthy();
    expect((await leadsNamed("Resume")).map((l) => l.name)).toEqual(["Resume 1", "Resume 2"]);

    // The cause is fixed (here: the stored row is corrected) and the job is retried.
    await pool.query(
      "UPDATE app.lead_imports SET rows = jsonb_set(rows, '{2,lead,phone}', '\"+919884225678\"') WHERE id=$1",
      [id],
    );
    expect(await runLeadImport(db, { tenantId: T1, importId: id, batchSize: 2 })).toEqual({
      status: "done",
      createdCount: 4,
    });
    expect((await leadsNamed("Resume")).map((l) => l.name)).toEqual([
      "Resume 1",
      "Resume 2",
      "Resume 3",
      "Resume 4",
    ]);
    expect((await summary(id))?.failure).toBeNull();
  });

  it("gives up on the last attempt, keeping what was imported", async () => {
    const id = await create([good(2, "Give up 1"), good(3, "Give up 2", { phone: "not a number" })]);
    await db.withTenant(T1, (tx) => queueLeadImport(tx, id));
    await expect(
      runLeadImport(db, { tenantId: T1, importId: id, batchSize: 1, lastAttempt: true }),
    ).rejects.toThrow();
    expect(await summary(id)).toMatchObject({ status: "failed", processedRows: 1, createdCount: 1 });
    expect((await summary(id))?.finishedAt).not.toBeNull();
    expect(await runLeadImport(db, { tenantId: T1, importId: id })).toEqual({
      status: "failed",
      createdCount: 1,
    });
  });

  it("lists a tenant's recent imports, newest first", async () => {
    const list = await db.withTenant(T1, (tx) => listLeadImports(tx));
    expect(list.length).toBeGreaterThanOrEqual(6);
    expect(list.map((i) => i.createdAt.getTime())).toEqual(
      [...list.map((i) => i.createdAt.getTime())].sort((a, b) => b - a),
    );
    expect(await db.withTenant(T2, (tx) => listLeadImports(tx))).toEqual([]);
  });
});
