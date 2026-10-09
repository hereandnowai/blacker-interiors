import { runLeadImport } from "@designos/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { DB, JOB_QUEUE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const ADMIN = "admin@test-interiors.example";
const EXEC = "imp-exec@test-interiors.example";
const BLACKER = "admin@blacker.example";

/** Stands in for the worker's queue: remembers the jobs, and can refuse them like a queue that is down. */
const queued: { name: string; data: Record<string, unknown> }[] = [];
let queueDown = false;
const queue: JobQueue = {
  enqueue: (name, data) => {
    if (queueDown) return Promise.reject(new Error("ECONNREFUSED"));
    queued.push({ name, data });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};

const call = (method: "get" | "post", path: string, email: string, tenant = "test-interiors") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const upload = (content: string, email = ADMIN, filename = "leads.csv") =>
  call("post", "/lead-imports", email).send({ filename, content });

const FILE =
  "Name,Mobile,Email,Source,City,Budget,Internal ref\n" +
  "Import One,050 123 4001,one@example.ae,Referral,Dubai,250000,A-1\n" +
  ",050 123 4002,,,,,A-2\n" +
  "Import Three,12345,three@example.ae,,Sharjah,,A-3\n" +
  "Import Four,,four@example.ae,walk-in,,,A-4\n";

beforeAll(async () => {
  h = await startApp({ configure: (b) => b.overrideProvider(JOB_QUEUE).useValue(queue) });
  await h.addUser(EXEC, "Asha Exec", "test-interiors", "sales_executive");
});

afterAll(async () => {
  await h.close();
});

describe("CSV import of leads", () => {
  let importId = "";

  it("offers a template and is for people who hand out leads", async () => {
    const res = await call("get", "/lead-imports", ADMIN).expect(200);
    expect(res.body.template).toMatch(/^Name,Phone,Email,Source,/);
    await call("get", "/lead-imports", EXEC).expect(403);
    await upload(FILE, EXEC).expect(403);
  });

  it("checks an uploaded file and shows it as a preview, creating nothing yet", async () => {
    const res = await upload(FILE).expect(201);
    importId = res.body.id as string;
    expect(res.body).toMatchObject({
      filename: "leads.csv",
      status: "preview",
      totalRows: 4,
      validRows: 2,
      createdCount: 0,
      ignoredColumns: ["Internal ref"],
      by: { name: "Test Admin" },
    });
    expect(res.body.preview).toHaveLength(4);
    expect(res.body.preview[0]).toMatchObject({
      line: 2,
      errors: [],
      lead: {
        name: "Import One",
        phone: "+971501234001",
        email: "one@example.ae",
        source: "referral",
        city: "Dubai",
        budgetMaxMinor: 25_000_000,
      },
    });
    expect(res.body.errorRows).toEqual([
      expect.objectContaining({ line: 3, lead: null, errors: ["name_required"] }),
      expect.objectContaining({ line: 4, lead: null, errors: ["phone_invalid"] }),
    ]);
    expect(res.body.errorRows[1].raw).toMatchObject({ Name: "Import Three", Mobile: "12345" });
    const leads = await h.pool.query("SELECT 1 FROM app.leads WHERE name LIKE 'Import %'");
    expect(leads.rowCount).toBe(0);
    expect(queued).toEqual([]);
    // Another workspace cannot see it.
    await call("get", `/lead-imports/${importId}`, BLACKER, "blacker").expect(404);
    expect((await call("get", "/lead-imports", BLACKER, "blacker").expect(200)).body.items).toEqual([]);
  });

  it("refuses files it cannot use, saying why", async () => {
    const reason = async (content: string): Promise<string> =>
      (await upload(content).expect(400)).body.error.details.reason as string;
    expect(await reason("Name,Phone\n")).toBe("empty");
    expect(await reason("Phone,City\n050 123 4001,Dubai\n")).toBe("no_name_column");
    expect(await reason(`Name\n${"A\n".repeat(5_001)}`)).toBe("too_many_rows");
    await call("post", "/lead-imports", ADMIN).send({ filename: "x.csv" }).expect(400);
    await call("post", "/lead-imports", ADMIN)
      .send({ filename: "x.csv", content: `Name\n${"x".repeat(1_000_100)}` })
      .expect(400);
  });

  it("stays a preview when the queue cannot take the job, then starts once it can", async () => {
    queueDown = true;
    const down = await call("post", `/lead-imports/${importId}/start`, ADMIN).expect(503);
    expect(down.body.error.code).toBe("queue_unavailable");
    expect((await call("get", `/lead-imports/${importId}`, ADMIN).expect(200)).body.status).toBe("preview");
    queueDown = false;

    await call("post", `/lead-imports/${importId}/start`, EXEC).expect(403);
    const started = await call("post", `/lead-imports/${importId}/start`, ADMIN).expect(200);
    expect(started.body.status).toBe("queued");
    const tenantId = (await h.pool.query("SELECT id FROM platform.tenants WHERE slug='test-interiors'"))
      .rows[0].id as string;
    expect(queued).toEqual([{ name: "lead-import", data: { tenantId, importId } }]);
    const again = await call("post", `/lead-imports/${importId}/start`, ADMIN).expect(409);
    expect(again.body.error.code).toBe("already_started");
    expect(queued).toHaveLength(1);
  });

  it("shows the result once the worker has run the job", async () => {
    // What the worker does with the queued job (apps/worker runs exactly this function).
    const job = queued[0]?.data as { tenantId: string; importId: string };
    await runLeadImport(h.app.get(DB), job);
    const done = await call("get", `/lead-imports/${importId}`, ADMIN).expect(200);
    expect(done.body).toMatchObject({ status: "done", processedRows: 4, createdCount: 2, failure: null });
    expect(done.body.finishedAt).not.toBeNull();
    const leads = (await call("get", "/leads?q=import&limit=100", ADMIN).expect(200)).body.items as {
      name: string;
      source: string;
      budgetCurrency: string | null;
      firstResponseDueAt: string | null;
    }[];
    expect(leads.map((l) => [l.name, l.source]).sort()).toEqual([
      ["Import Four", "walk_in"],
      ["Import One", "referral"],
    ]);
    expect(leads.find((l) => l.name === "Import One")).toMatchObject({
      budgetCurrency: "AED",
      firstResponseDueAt: null,
    });
    const list = (await call("get", "/lead-imports", ADMIN).expect(200)).body.items as { id: string }[];
    expect(list.map((i) => i.id)).toContain(importId);
    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='lead_import' AND entity_id=$1 ORDER BY created_at",
      [importId],
    );
    expect(audit.rows.map((r) => r.action as string)).toEqual([
      "POST /lead-imports",
      "POST /lead-imports/:id/start",
      "system.lead_import.done",
    ]);
  });

  it("will not start a file with nothing to import", async () => {
    const res = await upload("Name,Phone\n,050 123 4001\n").expect(201);
    const refused = await call("post", `/lead-imports/${res.body.id as string}/start`, ADMIN).expect(409);
    expect(refused.body.error.code).toBe("nothing_to_import");
    await call("post", "/lead-imports/00000000-0000-4000-8000-000000000000/start", ADMIN).expect(404);
  });
});
