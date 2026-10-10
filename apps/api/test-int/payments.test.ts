import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "pay-manager@blacker.example";
const ACCOUNTS = "pay-accounts@blacker.example";
const EXEC = "pay-exec@blacker.example";
const OUTSIDER = "pay-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const store = createMemoryStore();
let projectId = "";
let contractId = "";
let invoiceId = "";

const call = (method: "get" | "post" | "put" | "delete", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
/** "Today" in India, where the workspace is. */
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const pay = (email: string, body: Record<string, unknown>, id = invoiceId) =>
  call("post", `/invoices/${id}/payments`, email).send({ method: "upi", paidOn: today(), ...body });
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");

beforeAll(async () => {
  h = await startApp({ configure: (b) => b.overrideProvider(STORAGE).useValue(store) });
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ACCOUNTS, "Anil Accounts", "blacker", "accounts");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Payment Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Payment 216/4", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId: exec }).expect(200);
  // A signed contract of 1,180.00 in two parts; its first invoice, of 708.00, is issued.
  const quote = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
  const quoteId = quote.body.id as string;
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({
      title: "Bedroom works",
      issueDate: day(0),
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
  contractId = contract.body.id as string;
  await call("post", `/contracts/${contractId}/sign`, MANAGER)
    .send({ signedByName: "Sangeetha R" })
    .expect(200);
  const invoice = await call("post", `/contracts/${contractId}/invoices`, ACCOUNTS)
    .send({ milestone: 0, kind: "tax_invoice" })
    .expect(201);
  invoiceId = invoice.body.id as string;
  await call("post", `/invoices/${invoiceId}/issue`, ACCOUNTS).send({}).expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("payments for an invoice", () => {
  let first = "";
  let second = "";
  const reference = `UTR${RUN}A`;

  it("start with nothing paid; only those who bill may record money", async () => {
    const before = await call("get", `/invoices/${invoiceId}/payments`, ACCOUNTS).expect(200);
    expect(before.body).toEqual({
      invoiceId,
      status: "issued",
      currency: "INR",
      totalMinor: 70800,
      paidMinor: 0,
      outstandingMinor: 70800,
      canRecord: true,
      items: [],
    });
    expect((await call("get", `/invoices/${invoiceId}/payments`, EXEC).expect(200)).body.canRecord).toBe(
      false,
    );
    await pay(EXEC, { amount: "100" }).expect(403);
    await call("get", `/invoices/${invoiceId}/payments`, OUTSIDER).expect(404);
    await call("get", `/invoices/${invoiceId}/payments`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("are for an amount that can be one, on a day that has come, and never more than is outstanding", async () => {
    await pay(ACCOUNTS, { amount: "abc" }).expect(400);
    await pay(ACCOUNTS, { amount: "100", method: "barter" }).expect(400);
    expect((await pay(ACCOUNTS, { amount: "12.345" }).expect(400)).body.error.code).toBe("too_many_decimals");
    expect((await pay(ACCOUNTS, { amount: "0" }).expect(409)).body.error.code).toBe("amount_invalid");
    expect((await pay(ACCOUNTS, { amount: "100", paidOn: day(3) }).expect(409)).body.error.code).toBe(
      "paid_in_future",
    );
    expect((await pay(ACCOUNTS, { amount: "708.01" }).expect(409)).body.error.code).toBe("over_paid");
    // Money is not recorded against a draft, nor against a proforma.
    const draft = await call("post", `/contracts/${contractId}/invoices`, ACCOUNTS)
      .send({ milestone: 1, kind: "tax_invoice" })
      .expect(201);
    expect(
      (await pay(ACCOUNTS, { amount: "100" }, draft.body.id as string).expect(409)).body.error.code,
    ).toBe("invoice_wrong_state");
    const proforma = await call("post", `/contracts/${contractId}/invoices`, ACCOUNTS)
      .send({ milestone: 1, kind: "proforma" })
      .expect(201);
    await call("post", `/invoices/${proforma.body.id as string}/issue`, ACCOUNTS)
      .send({})
      .expect(200);
    expect(
      (await pay(ACCOUNTS, { amount: "100" }, proforma.body.id as string).expect(409)).body.error.code,
    ).toBe("not_a_tax_invoice");
    expect((await call("get", `/invoices/${invoiceId}/payments`, ACCOUNTS).expect(200)).body.items).toEqual(
      [],
    );
  });

  it("in part leave the invoice partly paid, with a receipt number and what is still to come", async () => {
    const part = await pay(ACCOUNTS, { amount: "500", reference, notes: "First part" }).expect(201);
    expect(part.body).toMatchObject({ status: "part_paid", paidMinor: 50000, outstandingMinor: 20800 });
    expect(part.body.items).toHaveLength(1);
    const p = part.body.items[0] as { id: string; receiptNumber: string };
    first = p.id;
    expect(p).toMatchObject({
      amountMinor: 50000,
      currency: "INR",
      method: "upi",
      reference,
      paidOn: today(),
      notes: "First part",
      recordedBy: "Anil Accounts",
      voided: null,
      proofs: [],
    });
    expect(p.receiptNumber).toMatch(/^RCT\/\d\d-\d\d\/\d{4}$/);
    expect((await call("get", `/invoices/${invoiceId}`, EXEC).expect(200)).body.status).toBe("part_paid");
  });

  it("with a reference that is already used are taken only when that is meant", async () => {
    const twice = await pay(ACCOUNTS, {
      amount: "208",
      method: "bank_transfer",
      reference: reference.toLowerCase(),
    }).expect(409);
    expect(twice.body.error.code).toBe("reference_used");
    expect(twice.body.error.message).toContain("RCT/");
    const meant = await pay(ACCOUNTS, {
      amount: "8",
      method: "bank_transfer",
      reference: reference.toLowerCase(),
      sameReference: true,
    }).expect(201);
    expect(meant.body).toMatchObject({ status: "part_paid", paidMinor: 50800, outstandingMinor: 20000 });
    // The rest, by cheque: the invoice is paid, and takes no more.
    const rest = await pay(ACCOUNTS, { amount: "200.00", method: "cheque", reference: `CHQ${RUN}` }).expect(
      201,
    );
    expect(rest.body).toMatchObject({
      status: "paid",
      paidMinor: 70800,
      outstandingMinor: 0,
      canRecord: false,
    });
    const numbers = (rest.body.items as { receiptNumber: string }[]).map((x) =>
      Number(x.receiptNumber.slice(-4)),
    );
    expect(numbers).toEqual([numbers[0], (numbers[0] ?? 0) + 1, (numbers[0] ?? 0) + 2]);
    second = (rest.body.items as { id: string }[])[2]?.id ?? "";
    expect((await pay(ACCOUNTS, { amount: "1" }).expect(409)).body.error.code).toBe("invoice_wrong_state");
    expect((await call("get", `/invoices/${invoiceId}`, EXEC).expect(200)).body.status).toBe("paid");
  });

  it("are found by their reference, by those who can see their project", async () => {
    const found = await call("get", `/payments?reference=${reference.toLowerCase()}`, EXEC).expect(200);
    expect(found.body.items).toHaveLength(2);
    expect(found.body.items[0]).toMatchObject({ id: first, projectId, amountMinor: 50000 });
    expect(found.body.items[0].invoiceNumber).toMatch(/^INV\//);
    expect((await call("get", `/payments?reference=${reference}`, OUTSIDER).expect(200)).body.items).toEqual(
      [],
    );
    expect(
      (await call("get", `/payments?reference=${reference}`, UAE_ADMIN, "test-interiors").expect(200)).body
        .items,
    ).toEqual([]);
    await call("get", "/payments", EXEC).expect(400);
  });

  it("carry their proof: attached by those who bill, read by those who see the invoice", async () => {
    const upload = (email: string, bytes: Buffer, name = "transfer.pdf") =>
      call("post", `/payments/${first}/proofs`, email)
        .set("Content-Type", "application/pdf")
        .set("X-File-Name", encodeURIComponent(name))
        .send(bytes);
    await upload(EXEC, PDF).expect(403);
    await upload(ACCOUNTS, Buffer.from("<html>no</html>")).expect(400);
    const done = await upload(ACCOUNTS, PDF, "UPI screenshot.pdf").expect(201);
    const proofs = (done.body.items as { id: string; proofs: { id: string; fileName: string }[] }[]).find(
      (x) => x.id === first,
    )?.proofs;
    expect(proofs).toMatchObject([{ fileName: "UPI screenshot.pdf", contentType: "application/pdf" }]);
    const fileId = proofs?.[0]?.id ?? "";
    const file = await call("get", `/payments/${first}/proofs/${fileId}/file`, EXEC).buffer(true).expect(200);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    await call("get", `/payments/${first}/proofs/${fileId}/file`, OUTSIDER).expect(404);
    await call("get", `/payments/${second}/proofs/${fileId}/file`, EXEC).expect(404);
    await call("delete", `/payments/${first}/proofs/${fileId}`, EXEC).expect(403);
    const gone = await call("delete", `/payments/${first}/proofs/${fileId}`, ACCOUNTS).expect(200);
    expect(
      (gone.body.items as { id: string; proofs: unknown[] }[]).find((x) => x.id === first)?.proofs,
    ).toEqual([]);
    expect(store.keys().some((k) => k.includes(fileId))).toBe(false);
  });

  it("recorded by mistake are taken back with a reason, and the invoice is open again", async () => {
    await call("post", `/payments/${second}/void`, EXEC).send({ reason: "Mine" }).expect(403);
    await call("post", `/payments/${second}/void`, ACCOUNTS).send({}).expect(400);
    const back = await call("post", `/payments/${second}/void`, ACCOUNTS)
      .send({ reason: "The cheque was returned" })
      .expect(200);
    expect(back.body).toMatchObject({
      status: "part_paid",
      paidMinor: 50800,
      outstandingMinor: 20000,
      canRecord: true,
    });
    const voided = (back.body.items as { id: string; voided: unknown; receiptNumber: string }[]).find(
      (x) => x.id === second,
    );
    expect(voided?.voided).toMatchObject({ by: "Anil Accounts", reason: "The cheque was returned" });
    expect(voided?.receiptNumber).toMatch(/^RCT\//); // its number stays used
    expect(
      (await call("post", `/payments/${second}/void`, ACCOUNTS).send({ reason: "Again" }).expect(409)).body
        .error.code,
    ).toBe("payment_voided");
    await call("post", `/payments/${second}/void`, UAE_ADMIN, "test-interiors")
      .send({ reason: "x" })
      .expect(404);
    // A voided payment's reference is free again.
    await pay(ACCOUNTS, { amount: "200", method: "cheque", reference: `CHQ${RUN}` }).expect(201);
    expect((await call("get", `/invoices/${invoiceId}`, EXEC).expect(200)).body.status).toBe("paid");

    const audit = await h.pool.query(
      "SELECT action, after FROM app.audit_events WHERE entity_type='payment' AND after->>'invoiceId'=$1 ORDER BY created_at",
      [invoiceId],
    );
    expect(audit.rows.map((r) => (r.action as string).split("/").pop())).toEqual([
      "payments",
      "payments",
      "payments",
      "void",
      "payments",
    ]);
    expect(audit.rows.at(-1)?.after).toMatchObject({ status: "paid", paidMinor: 70800 });
  });
});
