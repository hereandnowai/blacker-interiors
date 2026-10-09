import {
  createDb,
  createLeadImport,
  listLeadImports,
  queueLeadImport,
  seed,
  type LeadImportRow,
} from "@designos/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dispatch, InvalidJobError } from "../src/worker.js";
import { urls } from "./env.js";

// Needs the database only: the job is called through `dispatch`, exactly as the queue calls it.
const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
let tenantId = "";

const row = (line: number, name: string, phone: string | null = null): LeadImportRow => ({
  line,
  errors: [],
  lead: {
    name,
    phone,
    email: null,
    source: "csv_import",
    propertyType: null,
    configuration: null,
    locality: null,
    city: null,
    budgetMinMinor: null,
    budgetMaxMinor: null,
    notes: null,
  },
});
const queued = async (rows: LeadImportRow[]): Promise<string> => {
  const id = await db.withTenant(tenantId, (tx) =>
    createLeadImport(tx, { tenantId, filename: "worker.csv", rows, ignoredColumns: [], userId: null }),
  );
  await db.withTenant(tenantId, (tx) => queueLeadImport(tx, id));
  return id;
};
const status = async (id: string) => (await db.withTenant(tenantId, (tx) => listLeadImports(tx, id)))[0];
const count = async (prefix: string): Promise<number> =>
  (await pool.query("SELECT count(*)::int AS n FROM app.leads WHERE name LIKE $1", [`${prefix}%`])).rows[0]
    .n as number;

beforeAll(async () => {
  await seed(urls.platform);
  tenantId = (await pool.query("SELECT id FROM platform.tenants WHERE slug='blacker'")).rows[0].id as string;
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("lead-import job", () => {
  it("creates the leads of a queued import and reports the result", async () => {
    const id = await queued([
      row(2, "Worker import 1"),
      { line: 3, lead: null, errors: ["name_required"] },
      row(4, "Worker import 2"),
    ]);
    expect(await dispatch({ db }, "lead-import", { tenantId, importId: id })).toEqual({
      status: "done",
      createdCount: 2,
    });
    expect(await count("Worker import")).toBe(2);
    expect(await status(id)).toMatchObject({ status: "done", processedRows: 3, createdCount: 2 });
    // Delivered twice (a queue may do that): nothing more is created.
    expect(await dispatch({ db }, "lead-import", { tenantId, importId: id })).toEqual({
      status: "done",
      createdCount: 2,
    });
    expect(await count("Worker import")).toBe(2);
  });

  it("leaves a failing import to be retried while retries remain, and marks it failed on the last attempt", async () => {
    const id = await queued([row(2, "Worker retry 1"), row(3, "Worker retry 2", "not a phone number")]);
    await expect(
      dispatch({ db }, "lead-import", { tenantId, importId: id }, { lastAttempt: false }),
    ).rejects.toThrow();
    // Nothing of the failed batch was kept, so the import is still waiting; the reason is on record.
    expect(await status(id)).toMatchObject({ status: "queued", processedRows: 0 });
    expect((await status(id))?.failure).toBeTruthy();
    await expect(
      dispatch({ db }, "lead-import", { tenantId, importId: id }, { lastAttempt: true }),
    ).rejects.toThrow();
    expect(await status(id)).toMatchObject({ status: "failed" });
    expect(await count("Worker retry")).toBe(0); // both rows were in the one batch that failed
  });

  it("rejects a job without a workspace or an import, and ignores an import of another workspace", async () => {
    await expect(dispatch({ db }, "lead-import", { tenantId })).rejects.toBeInstanceOf(InvalidJobError);
    await expect(dispatch({ db }, "lead-import", { importId: tenantId })).rejects.toBeInstanceOf(
      InvalidJobError,
    );
    const id = await queued([row(2, "Worker other tenant")]);
    const other = (await pool.query("SELECT id FROM platform.tenants WHERE slug='test-interiors'")).rows[0]
      .id as string;
    expect(await dispatch({ db }, "lead-import", { tenantId: other, importId: id })).toEqual({
      status: "not_found",
      createdCount: 0,
    });
    expect(await count("Worker other tenant")).toBe(0);
  });
});
