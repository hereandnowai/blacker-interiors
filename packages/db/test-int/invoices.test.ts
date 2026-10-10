import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContractValue, InvoiceDetails } from "@designos/config";
import { exportDocuments, exportPayments } from "../src/billing-export.js";
import { createDb } from "../src/client.js";
import { cancelInvoice, createInvoice, deleteInvoice, findInvoices, issueInvoice } from "../src/invoices.js";
import { raiseInvoiceReminders } from "../src/notifications.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
const T1 = randomUUID();
const T2 = randomUUID();
let project = "";
let contract = "";

const one = async (sql: string, params: unknown[]): Promise<string> =>
  (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;

/** 60% of 1,180.00: 600.00 taxable, 54.00 of central and 54.00 of state tax. */
const AMOUNTS: ContractValue = {
  groups: [
    {
      rate: "18",
      taxableMinor: 60000,
      components: [
        { name: "CGST", rate: "9", amountMinor: 5400 },
        { name: "SGST", rate: "9", amountMinor: 5400 },
      ],
    },
  ],
  taxableMinor: 60000,
  taxMinor: 10800,
  roundingMinor: 0,
  totalMinor: 70800,
};
const DETAILS: InvoiceDetails = {
  seller: { name: "Blacker Interiors", address: "Chennai", taxNumber: "33AABCU9603R1ZM" },
  buyer: { name: "Sangeetha", lines: ["216/4"], taxNumber: null },
  placeOfSupply: "TN",
  serviceCode: "995473",
  contractNumber: "C-2026-0001",
  quoteNumber: "Q-2026-0001",
  upi: { address: "blacker@okbank", payeeName: "Blacker Interiors" },
  bank: null,
};
const raise = (milestoneIndex: number, kind: "tax_invoice" | "proforma" = "tax_invoice", tenant = T1) =>
  db.withTenant(tenant, (tx) =>
    createInvoice(tx, {
      tenantId: tenant,
      userId: null,
      projectId: project,
      contractId: contract,
      kind,
      milestoneIndex,
      label: milestoneIndex === 0 ? "Advance" : "On handover",
      currency: "INR",
      amounts: AMOUNTS,
    }),
  );
const issue = (id: string, o: { period?: string; issueDate?: string; tenant?: string } = {}) =>
  db.withTenant(o.tenant ?? T1, (tx) =>
    issueInvoice(tx, {
      tenantId: o.tenant ?? T1,
      id,
      userId: null,
      period: o.period ?? "26-27",
      number: (n) => `INV/${o.period ?? "26-27"}/${String(n).padStart(4, "0")}`,
      issueDate: o.issueDate ?? "2026-10-10",
      dueDate: o.issueDate ?? "2026-10-17",
      details: DETAILS,
      notes: "Thank you.",
    }),
  );
const read = async (id: string, tenant = T1) =>
  (await db.withTenant(tenant, (tx) => findInvoices(tx, { id })))[0];

beforeAll(async () => {
  const tag = randomUUID().slice(0, 6);
  for (const [id, slug] of [
    [T1, `inv-a-${tag}`],
    [T2, `inv-b-${tag}`],
  ] as const) {
    await pool.query(
      "INSERT INTO platform.tenants(id,slug,name,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,'IN','INR','en','ft','sqft','Asia/Kolkata')",
      [id, slug],
    );
  }
  const client = await one("INSERT INTO app.clients(tenant_id,name) VALUES ($1,'Sangeetha')", [T1]);
  project = await one("INSERT INTO app.projects(tenant_id,name,client_id) VALUES ($1,'216/4',$2)", [
    T1,
    client,
  ]);
  const quote = await one("INSERT INTO app.quotes(tenant_id,project_id,number) VALUES ($1,$2,'Q-INV-1')", [
    T1,
    project,
  ]);
  const version = await one(
    "INSERT INTO app.quote_versions(tenant_id,quote_id,version_no,currency,length_unit,area_unit,status) VALUES ($1,$2,1,'INR','ft','sqft','accepted')",
    [T1, quote],
  );
  contract = await one(
    `INSERT INTO app.contracts(tenant_id,project_id,quote_id,quote_version_id,number,currency,value,total_minor,status,signed_at,signed_by_name)
     VALUES ($1,$2,$3,$4,'C-INV-1','INR',$5::jsonb,118000,'signed',now(),'Sangeetha')`,
    [T1, project, quote, version, JSON.stringify({ ...AMOUNTS, totalMinor: 118000 })],
  );
});

afterAll(async () => {
  await db.close();
  await pool.end();
});

describe("invoices", () => {
  let first = "";

  it("are raised in draft for a milestone of a contract, without a number", async () => {
    first = (await raise(0))?.id ?? "";
    expect(await read(first)).toMatchObject({
      kind: "tax_invoice",
      status: "draft",
      number: null,
      projectId: project,
      contractId: contract,
      contractNumber: "C-INV-1",
      milestoneIndex: 0,
      label: "Advance",
      currency: "INR",
      amounts: AMOUNTS,
      totalMinor: 70800,
      issueDate: null,
      dueDate: null,
      details: {},
      issuedAt: null,
    });
    // One of a kind in force per milestone; a proforma for the same milestone is another document.
    expect(await raise(0)).toBeNull();
    expect(await raise(0, "proforma")).not.toBeNull();
    expect(await raise(1)).not.toBeNull();
    expect(await db.withTenant(T1, (tx) => findInvoices(tx, { contractId: contract }))).toHaveLength(3);
    expect(await db.withTenant(T1, (tx) => findInvoices(tx, { projectId: project }))).toHaveLength(3);
  });

  it("cannot be seen or changed from another workspace", async () => {
    expect(await read(first, T2)).toBeUndefined();
    expect(await db.withTenant(T2, (tx) => findInvoices(tx, { contractId: contract }))).toEqual([]);
    expect(await issue(first, { tenant: T2 })).toBeNull();
    expect(
      await db.withTenant(T2, (tx) =>
        cancelInvoice(tx, { id: first, from: ["draft"], userId: null, reason: "x" }),
      ),
    ).toBe(false);
    expect(await db.withTenant(T2, (tx) => deleteInvoice(tx, first))).toBe(false);
    expect((await read(first))?.status).toBe("draft");
  });

  it("get the next number of their series and year when they are issued, once", async () => {
    expect(await issue(first)).toEqual({ number: "INV/26-27/0001" });
    expect(await read(first)).toMatchObject({
      status: "issued",
      number: "INV/26-27/0001",
      issueDate: "2026-10-10",
      dueDate: "2026-10-17",
      details: DETAILS,
      notes: "Thank you.",
    });
    expect((await read(first))?.issuedAt).toBeInstanceOf(Date);
    // Issued already: nothing happens, and no number is used up.
    expect(await issue(first)).toBeNull();
    const [, proforma, second] = await db.withTenant(T1, (tx) => findInvoices(tx, { contractId: contract }));
    expect(await issue(second?.id ?? "")).toEqual({ number: "INV/26-27/0002" });
    // A proforma counts in a series of its own; another financial year starts again; so does another workspace.
    const pi = await db.withTenant(T1, (tx) =>
      issueInvoice(tx, {
        tenantId: T1,
        id: proforma?.id ?? "",
        userId: null,
        period: "26-27",
        number: (n) => `PI/26-27/${String(n).padStart(4, "0")}`,
        issueDate: "2026-10-10",
        dueDate: "2026-10-10",
        details: DETAILS,
        notes: null,
      }),
    );
    expect(pi).toEqual({ number: "PI/26-27/0001" });
  });

  it("issued at the same moment never share a number", async () => {
    // Milestones 2 to 7 of the same contract, issued together.
    const ids: string[] = [];
    for (let m = 2; m < 8; m += 1) ids.push((await raise(m))?.id ?? "");
    const numbers = await Promise.all(
      ids.map((id) => issue(id, { period: "27-28", issueDate: "2027-04-01" })),
    );
    expect(numbers.map((n) => n?.number).sort()).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => `INV/27-28/000${String(n)}`),
    );
  });

  it("are removed while in draft, and cancelled afterwards, which makes room for another", async () => {
    const draft = (await raise(8))?.id ?? "";
    expect(await db.withTenant(T1, (tx) => deleteInvoice(tx, first))).toBe(false);
    expect(await db.withTenant(T1, (tx) => deleteInvoice(tx, draft))).toBe(true);
    expect(await read(draft)).toBeUndefined();

    expect(
      await db.withTenant(T1, (tx) =>
        cancelInvoice(tx, { id: first, from: ["draft"], userId: null, reason: "Raised by mistake" }),
      ),
    ).toBe(false);
    expect(
      await db.withTenant(T1, (tx) =>
        cancelInvoice(tx, { id: first, from: ["issued"], userId: null, reason: "Raised by mistake" }),
      ),
    ).toBe(true);
    expect(await read(first)).toMatchObject({
      status: "cancelled",
      number: "INV/26-27/0001",
      cancelReason: "Raised by mistake",
    });
    // Its number stays used; the milestone can be invoiced again.
    const again = (await raise(0))?.id ?? "";
    expect(again).not.toBe("");
    expect((await issue(again))?.number).toBe("INV/26-27/0003");
  });

  it("keep their contract from being removed", async () => {
    await expect(pool.query("DELETE FROM app.contracts WHERE id=$1", [contract])).rejects.toThrow(
      /foreign key/,
    );
  });
});

describe("reminders that an invoice is due", () => {
  it("go to those who bill three days ahead, on the day and every week after, once a day, while something is due", async () => {
    // Two people of the workspace: one who bills, one who does not.
    const person = async (email: string, role: string): Promise<string> => {
      const user = await one("INSERT INTO platform.users(email, display_name) VALUES ($1,$1)", [email]);
      const roleId = (
        await pool.query(
          "INSERT INTO app.roles(tenant_id,key,name,is_system) VALUES ($1,$2,$2,false) ON CONFLICT (tenant_id,key) DO UPDATE SET name=EXCLUDED.name RETURNING id",
          [T1, role],
        )
      ).rows[0].id as string;
      await pool.query(
        "INSERT INTO app.memberships(tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,'active')",
        [T1, user, roleId],
      );
      return user;
    };
    const tag = randomUUID().slice(0, 6);
    const biller = await person(`biller-${tag}@inv.example`, "bills");
    await person(`reader-${tag}@inv.example`, "reads");
    await pool.query(
      "INSERT INTO app.role_permissions(tenant_id,role_id,permission) SELECT $1, id, 'invoices.write' FROM app.roles WHERE tenant_id=$1 AND key='bills'",
      [T1],
    );
    // The invoices issued above stay out of this: only one, due on 2026-12-10, is watched.
    await pool.query("UPDATE app.invoices SET due_date = NULL WHERE tenant_id=$1 AND status <> 'draft'", [
      T1,
    ]);
    const id = (await raise(9))?.id ?? "";
    await db.withTenant(T1, (tx) =>
      issueInvoice(tx, {
        tenantId: T1,
        id,
        userId: null,
        period: "26-27",
        number: (n) => `INV/26-27/9${String(n).padStart(3, "0")}`,
        issueDate: "2026-12-01",
        dueDate: "2026-12-10",
        details: DETAILS,
        notes: null,
      }),
    );
    const remind = (today: string) => db.withTenant(T1, (tx) => raiseInvoiceReminders(tx, today));
    const told = async () =>
      (
        await pool.query(
          "SELECT user_id, detail->>'stage' AS stage, subject FROM app.notifications WHERE tenant_id=$1 AND kind='invoice_due' AND detail->>'invoiceId'=$2 ORDER BY created_at",
          [T1, id],
        )
      ).rows as { user_id: string; stage: string; subject: string }[];

    expect(await remind("2026-12-06")).toBe(0); // four days ahead: not yet
    expect(await remind("2026-12-07")).toBe(1); // three days ahead
    expect(await remind("2026-12-07")).toBe(0); // once a day
    expect(await remind("2026-12-09")).toBe(0);
    expect(await remind("2026-12-10")).toBe(1); // the day
    expect(await remind("2026-12-13")).toBe(0);
    expect(await remind("2026-12-17")).toBe(1); // a week after
    expect(await remind("2026-12-24")).toBe(1); // two weeks after
    const rows = await told();
    expect(rows.map((r) => r.stage)).toEqual(["soon", "today", "overdue", "overdue"]);
    // Only the person who bills is told, and the reminder names the invoice and the client.
    expect(new Set(rows.map((r) => r.user_id))).toEqual(new Set([biller]));
    expect(rows[0]?.subject).toMatch(/^INV\/26-27\/9\d{3}: Sangeetha$/);

    // Paid in full: nothing more is said. Another workspace is told nothing either way.
    await pool.query("UPDATE app.invoices SET status='paid' WHERE id=$1", [id]);
    expect(await remind("2026-12-31")).toBe(0);
    expect(await db.withTenant(T2, (tx) => raiseInvoiceReminders(tx, "2026-12-10"))).toBe(0);
    await expect(remind("10/12/2026")).rejects.toThrow(/date/);
  });
});

describe("what the accountant's exports are made of", () => {
  const OCTOBER = { from: "2026-10-01", to: "2026-10-31" };

  it("is the tax invoices and credit notes dated within the days asked for, of this workspace only", async () => {
    const docs = await db.withTenant(T1, (tx) => exportDocuments(tx, OCTOBER));
    // Issued on 2026-10-10 above: three tax invoices (one of them cancelled since). No proforma, no draft.
    expect(docs.map((d) => [d.type, d.number, d.status])).toEqual([
      ["tax_invoice", "INV/26-27/0001", "cancelled"],
      ["tax_invoice", "INV/26-27/0002", "issued"],
      ["tax_invoice", "INV/26-27/0003", "issued"],
    ]);
    expect(docs[1]).toMatchObject({
      date: "2026-10-10",
      againstNumber: null,
      projectName: "216/4",
      contractNumber: "C-INV-1",
      currency: "INR",
      amounts: AMOUNTS,
      details: DETAILS,
      reason: null,
    });
    expect(
      await db.withTenant(T1, (tx) => exportDocuments(tx, { from: "2026-10-11", to: "2026-10-31" })),
    ).toEqual([]);
    expect(await db.withTenant(T2, (tx) => exportDocuments(tx, OCTOBER))).toEqual([]);
    expect(await db.withTenant(T2, (tx) => exportPayments(tx, OCTOBER))).toEqual([]);
    await expect(
      db.withTenant(T1, (tx) => exportDocuments(tx, { from: "2026-10-01'; --", to: "2026-10-31" })),
    ).rejects.toThrow(/not a date/);
  });

  it("is only of the projects a person is on, for someone who does not see them all", async () => {
    const tag = randomUUID().slice(0, 6);
    const user = await one("INSERT INTO platform.users(email, display_name) VALUES ($1,$1)", [
      `member-${tag}@inv.example`,
    ]);
    const roleId = (
      await pool.query(
        "INSERT INTO app.roles(tenant_id,key,name,is_system) VALUES ($1,$2,$2,false) RETURNING id",
        [T1, `exports-${tag}`],
      )
    ).rows[0].id as string;
    await pool.query(
      "INSERT INTO app.memberships(tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,'active')",
      [T1, user, roleId],
    );
    const seen = () => db.withTenant(T1, (tx) => exportDocuments(tx, { ...OCTOBER, memberUserId: user }));
    expect(await seen()).toEqual([]);
    expect(await db.withTenant(T1, (tx) => exportPayments(tx, { ...OCTOBER, memberUserId: user }))).toEqual(
      [],
    );
    await pool.query("INSERT INTO app.project_members(tenant_id,project_id,user_id) VALUES ($1,$2,$3)", [
      T1,
      project,
      user,
    ]);
    expect(await seen()).toHaveLength(3);
  });
});
