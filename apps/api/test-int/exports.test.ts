import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "exp-manager@blacker.example";
const ACCOUNTS = "exp-accounts@blacker.example";
const EXEC = "exp-exec@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const CLIENT = `Export "Sangeetha" & Co ${RUN}`;
const PROJECT = `Export 216/4, ${RUN}`;
const BOM = String.fromCharCode(0xfeff);
let invoiceNumber = "";
let creditNumber = "";
let receiptNumber = "";

const call = (method: "get" | "post" | "put", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
/** "Today" in India, where the workspace is. */
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const day = (offset: number): string => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const range = (from = day(-1), to = day(1)): string => `from=${from}&to=${to}`;
/** The rows of a file that are about this run's project. */
const mine = (text: string): string[] => text.split("\r\n").filter((line) => line.includes(RUN));

beforeAll(async () => {
  h = await startApp();
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ACCOUNTS, "Anil Accounts", "blacker", "accounts");
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: CLIENT })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: PROJECT, clientId: client.body.id })
    .expect(201);
  // A signed contract of 1,180.00; its first invoice, of 708.00, is issued, 300.00 of it paid and 118.00 taken back.
  const quote = await call("post", `/projects/${project.body.id as string}/quotes`, MANAGER)
    .send({})
    .expect(201);
  const quoteId = quote.body.id as string;
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({
      title: "Bedroom works",
      issueDate: today(),
      validUntil: day(15),
      rounding: "none",
      schedule: [
        { label: "Advance", percent: "60" },
        { label: "On handover", percent: "40" },
      ],
      sections: [
        { title: "Bedroom", lines: [{ description: "Wardrobe", kind: "lump_sum", amount: "1000" }] },
      ],
    })
    .expect(200);
  await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
  const contract = await call("post", `/quotes/${quoteId}/contract`, MANAGER).send({}).expect(201);
  const contractId = contract.body.id as string;
  await call("post", `/contracts/${contractId}/sign`, MANAGER)
    .send({ signedByName: "Sangeetha R" })
    .expect(200);
  const invoice = await call("post", `/contracts/${contractId}/invoices`, ACCOUNTS)
    .send({ milestone: 0, kind: "tax_invoice" })
    .expect(201);
  const invoiceId = invoice.body.id as string;
  const issued = await call("post", `/invoices/${invoiceId}/issue`, ACCOUNTS).send({}).expect(200);
  invoiceNumber = issued.body.number as string;
  // A draft and a proforma, which are no business of the books.
  await call("post", `/contracts/${contractId}/invoices`, ACCOUNTS)
    .send({ milestone: 1, kind: "tax_invoice" })
    .expect(201);
  const paid = await call("post", `/invoices/${invoiceId}/payments`, ACCOUNTS)
    .send({ amount: "300", method: "upi", paidOn: today(), reference: `=UTR${RUN}` })
    .expect(201);
  receiptNumber = (paid.body.items as { receiptNumber: string }[])[0]?.receiptNumber ?? "";
  const credited = await call("post", `/invoices/${invoiceId}/credit-notes`, ACCOUNTS)
    .send({ amount: "118", reason: "The loft was left out" })
    .expect(201);
  creditNumber = (credited.body.credits as { number: string }[])[0]?.number ?? "";
});

afterAll(async () => {
  await h.close();
});

describe("the accountant's exports", () => {
  it("are for those who bill, of their own workspace, and for a range of days that makes sense", async () => {
    for (const file of ["invoices.csv", "payments.csv", "tally.xml"]) {
      await call("get", `/exports/${file}?${range()}`, EXEC).expect(403);
      await call("get", `/exports/${file}`, ACCOUNTS).expect(400);
      await call("get", `/exports/${file}?from=yesterday&to=${today()}`, ACCOUNTS).expect(400);
      await call("get", `/exports/${file}?${range(day(1), day(-1))}`, ACCOUNTS).expect(400);
      await call("get", `/exports/${file}?${range(day(-400), day(0))}`, ACCOUNTS).expect(400);
      // The other workspace gets a file, with nothing of this one in it.
      const other = await call("get", `/exports/${file}?${range()}`, UAE_ADMIN, "test-interiors").expect(200);
      expect(other.text).not.toContain(RUN);
    }
  });

  it("list tax invoices and credit notes as CSV: issued ones only, a credit note in the negative", async () => {
    const res = await call("get", `/exports/invoices.csv?${range()}`, ACCOUNTS).expect(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="invoices-${day(-1)}-to-${day(1)}.csv"`,
    );
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.text.startsWith(`${BOM}Type,Number,Date,`)).toBe(true);
    const rows = mine(res.text);
    expect(rows).toHaveLength(2);
    const client = `"Export ""Sangeetha"" & Co ${RUN}"`;
    expect(rows[0]).toContain(`Tax invoice,${invoiceNumber},${today()},`);
    expect(rows[0]).toContain(`,${client},`);
    expect(rows[0]).toContain(`,"${PROJECT}",`);
    expect(rows[0]).toContain(",Advance,");
    expect(rows[0]).toContain(",INR,600.00,54.00,54.00,0.00,0.00,0.00,0.00,708.00,part_paid,");
    expect(rows[1]).toContain(`Credit note,${creditNumber},${today()},,${invoiceNumber},${client},`);
    expect(rows[1]).toContain(
      ",INR,-100.00,-9.00,-9.00,0.00,0.00,0.00,0.00,-118.00,issued,The loft was left out",
    );
    // Nothing of it is in a range that ended before today.
    const before = await call("get", `/exports/invoices.csv?${range(day(-30), day(-1))}`, ACCOUNTS).expect(
      200,
    );
    expect(mine(before.text)).toEqual([]);
  });

  it("list payments as CSV, with a reference that cannot run as a formula", async () => {
    const res = await call("get", `/exports/payments.csv?${range(today(), today())}`, MANAGER).expect(200);
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="payments-${today()}-to-${today()}.csv"`,
    );
    const rows = mine(res.text);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toBe(
      `${receiptNumber},${today()},${invoiceNumber},"Export ""Sangeetha"" & Co ${RUN}","${PROJECT}",upi,'=UTR${RUN},INR,300.00,`,
    );
  });

  it("write the same documents as Tally vouchers with the workspace's ledger names", async () => {
    const res = await call("get", `/exports/tally.xml?${range()}`, ACCOUNTS).expect(200);
    expect(res.headers["content-type"]).toBe("application/xml; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="tally-vouchers-${day(-1)}-to-${day(1)}.xml"`,
    );
    const settings = await call("get", "/billing-settings", ACCOUNTS).expect(200);
    const ledgers = settings.body.settings.ledgers as { sales: string; cgst: string };
    const vouchers = res.text.split("<VOUCHER ").filter((v) => v.includes(RUN));
    expect(vouchers).toHaveLength(2);
    const party = `Export &quot;Sangeetha&quot; &amp; Co ${RUN}`;
    expect(vouchers[0]).toContain('VCHTYPE="Sales"');
    expect(vouchers[0]).toContain(`<VOUCHERNUMBER>${invoiceNumber}</VOUCHERNUMBER>`);
    expect(vouchers[0]).toContain(`<PARTYLEDGERNAME>${party}</PARTYLEDGERNAME>`);
    expect(vouchers[0]).toContain(`<LEDGERNAME>${ledgers.sales}</LEDGERNAME>`);
    expect(vouchers[0]).toContain(`<LEDGERNAME>${ledgers.cgst}</LEDGERNAME>`);
    expect([...(vouchers[0] ?? "").matchAll(/<AMOUNT>([^<]+)</g)].map((m) => m[1])).toEqual([
      "-708.00",
      "600.00",
      "54.00",
      "54.00",
    ]);
    expect(vouchers[1]).toContain('VCHTYPE="Credit Note"');
    expect(vouchers[1]).toContain(`<VOUCHERNUMBER>${creditNumber}</VOUCHERNUMBER>`);
    expect([...(vouchers[1] ?? "").matchAll(/<AMOUNT>([^<]+)</g)].map((m) => m[1])).toEqual([
      "118.00",
      "-100.00",
      "-9.00",
      "-9.00",
    ]);
  });

  it("leave no trace in the audit log: reading is not a change", async () => {
    const audit = await h.pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM app.audit_events WHERE action LIKE '%/exports/%'",
    );
    expect(audit.rows[0]?.n).toBe("0");
  });
});
