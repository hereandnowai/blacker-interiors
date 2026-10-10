import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "pay-manager@blacker.example";
const ACCOUNTS = "pay-accounts@blacker.example";
const EXEC = "pay-exec@blacker.example";
const OUTSIDER = "pay-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const store = createMemoryStore();
/** Stands in for the worker's queue. */
const queued: { name: string; data: Record<string, unknown> }[] = [];
const queue: JobQueue = {
  enqueue: (name, data) => {
    queued.push({ name, data });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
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
  h = await startApp({
    configure: (b) => b.overrideProvider(STORAGE).useValue(store).overrideProvider(JOB_QUEUE).useValue(queue),
  });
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
      creditedMinor: 0,
      paidMinor: 0,
      outstandingMinor: 70800,
      retentionHeldMinor: 0,
      dueNowMinor: 70800,
      canRecord: true,
      canCredit: true,
      items: [],
      credits: [],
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

describe("credit notes", () => {
  interface Amounts {
    groups: { taxableMinor: number; components: { name: string; amountMinor: number }[] }[];
    taxableMinor: number;
    taxMinor: number;
    roundingMinor: number;
    totalMinor: number;
  }
  const credit = (email: string, body: Record<string, unknown>, id: string) =>
    call("post", `/invoices/${id}/credit-notes`, email).send(body);
  let second = "";

  it("take back a part of an issued invoice with the invoice's own tax split, and never what is paid", async () => {
    // The second milestone's invoice: 472.00 (400.00 and 36.00 + 36.00 of tax). The draft from before is issued.
    const drafts = (await call("get", `/contracts/${contractId}/invoices`, ACCOUNTS).expect(200)).body
      .items as {
      id: string;
      milestone: number;
      kind: string;
    }[];
    second = drafts.find((i) => i.milestone === 1 && i.kind === "tax_invoice")?.id ?? "";
    await credit(ACCOUNTS, { reason: "Too early" }, second).expect(409); // still a draft
    await call("post", `/invoices/${second}/issue`, ACCOUNTS).send({}).expect(200);
    await credit(EXEC, { reason: "Mine" }, second).expect(403);
    await credit(ACCOUNTS, {}, second).expect(400);
    expect(
      (await credit(ACCOUNTS, { amount: "472.01", reason: "x" }, second).expect(409)).body.error.code,
    ).toBe("credit_too_large");
    expect((await credit(ACCOUNTS, { amount: "0", reason: "x" }, second).expect(409)).body.error.code).toBe(
      "credit_too_large",
    );
    const part = await credit(ACCOUNTS, { amount: "118", reason: "The loft was left out" }, second).expect(
      201,
    );
    expect(part.body).toMatchObject({
      status: "issued",
      creditedMinor: 11800,
      paidMinor: 0,
      outstandingMinor: 35400,
    });
    const note = part.body.credits[0] as { number: string; amounts: Amounts; totalMinor: number };
    expect(note.number).toMatch(/^CN\/\d\d-\d\d\/\d{4}$/);
    expect(note).toMatchObject({
      totalMinor: -11800,
      reason: "The loft was left out",
      issuedBy: "Anil Accounts",
    });
    // 118.00 in the invoice's proportions: 100.00 of taxable amount and 9.00 of each tax, all taken back.
    expect(note.amounts.taxableMinor).toBe(-10000);
    expect(note.amounts.groups[0]?.components.map((c) => [c.name, c.amountMinor])).toEqual([
      ["CGST", -900],
      ["SGST", -900],
    ]);

    // Money for what is left; what is paid cannot be credited.
    const paid = await pay(ACCOUNTS, { amount: "354" }, second).expect(201);
    expect(paid.body).toMatchObject({ status: "paid", outstandingMinor: 0, canCredit: false });
    expect((await pay(ACCOUNTS, { amount: "1" }, second).expect(409)).body.error.code).toBe(
      "invoice_wrong_state",
    );
    const late = await credit(ACCOUNTS, { reason: "All of it" }, second).expect(409);
    expect(late.body.error.code).toBe("invoice_paid");
  });

  it("in full leave the invoice credited, and its milestone free for another invoice", async () => {
    // Take the payment back, then credit everything that is still open: 354.00.
    const payments = (await call("get", `/invoices/${second}/payments`, ACCOUNTS).expect(200)).body.items as {
      id: string;
    }[];
    await call("post", `/payments/${payments[0]?.id ?? ""}/void`, ACCOUNTS)
      .send({ reason: "Refunded" })
      .expect(200);
    const whole = await credit(ACCOUNTS, { reason: "The handover was cancelled" }, second).expect(201);
    expect(whole.body).toMatchObject({
      status: "credited",
      creditedMinor: 47200,
      outstandingMinor: 0,
      canRecord: false,
      canCredit: false,
    });
    const notes = whole.body.credits as { number: string; amounts: Amounts; totalMinor: number }[];
    expect(notes.map((n) => n.totalMinor)).toEqual([-11800, -35400]);
    expect(Number(notes[1]?.number.slice(-4))).toBe(Number(notes[0]?.number.slice(-4)) + 1);
    // Together the credit notes are the invoice, column by column.
    const sum = (pick: (a: Amounts) => number): number => notes.reduce((n, c) => n + pick(c.amounts), 0);
    expect(sum((a) => a.taxableMinor)).toBe(-40000);
    expect(sum((a) => a.taxMinor)).toBe(-7200);
    expect((await call("get", `/invoices/${second}`, EXEC).expect(200)).body.status).toBe("credited");
    expect((await credit(ACCOUNTS, { reason: "Again" }, second).expect(409)).body.error.code).toBe(
      "invoice_wrong_state",
    );
    // The milestone can be invoiced afresh.
    await call("post", `/contracts/${contractId}/invoices`, ACCOUNTS)
      .send({ milestone: 1, kind: "tax_invoice" })
      .expect(201);
    // Not for a proforma, and not from another workspace.
    const proformas = (await call("get", `/contracts/${contractId}/invoices`, ACCOUNTS).expect(200)).body
      .items as {
      id: string;
      kind: string;
      status: string;
    }[];
    const proforma = proformas.find((i) => i.kind === "proforma" && i.status === "issued")?.id ?? "";
    expect((await credit(ACCOUNTS, { reason: "x" }, proforma).expect(409)).body.error.code).toBe(
      "not_a_tax_invoice",
    );
    await credit(UAE_ADMIN, { reason: "x" }, second).expect(403);
    const audit = await h.pool.query(
      "SELECT after FROM app.audit_events WHERE entity_type='credit_note' AND after->>'invoiceId'=$1 ORDER BY created_at",
      [second],
    );
    expect(audit.rows.map((r) => (r.after as { status: string }).status)).toEqual(["issued", "credited"]);
  });
});

describe("receipts and credit notes as PDFs", () => {
  const kept = async (documentId: string) =>
    (await h.pool.query("SELECT kind, entity_id, input FROM app.documents WHERE id=$1", [documentId]))
      .rows[0] as {
      kind: string;
      entity_id: string;
      input: { document: Record<string, unknown>; logo: unknown };
    };

  it("a receipt says from whom how much arrived, how, and for which invoice; a payment taken back has none", async () => {
    const payments = (await call("get", `/invoices/${invoiceId}/payments`, EXEC).expect(200)).body.items as {
      id: string;
      receiptNumber: string;
      amountMinor: number;
      voided: unknown;
    }[];
    const live = payments.find((p) => !p.voided && p.amountMinor === 50000);
    const taken = payments.find((p) => p.voided);
    const asked = await call("post", `/payments/${live?.id ?? ""}/pdf`, EXEC)
      .send({})
      .expect(202);
    expect(asked.body).toMatchObject({
      status: "pending",
      locale: "en",
      fileName: `${(live?.receiptNumber ?? "").replace(/\//g, "-")}-en.pdf`,
    });
    expect(queued.at(-1)).toEqual({
      name: "document-pdf",
      data: { tenantId: expect.any(String), documentId: asked.body.id },
    });
    const row = await kept(asked.body.id as string);
    expect(row.kind).toBe("receipt");
    expect(row.entity_id).toBe(live?.id);
    expect(row.input.document).toMatchObject({
      number: live?.receiptNumber,
      paidOn: today(),
      currency: "INR",
      amountMinor: 50000,
      amountInWords: "Five hundred rupees only",
      method: "upi",
      from: { name: "Payment Sangeetha" },
    });
    expect((row.input.document.invoice as { number: string }).number).toMatch(/^INV\//);
    // The same again is the same document; its state is read back; another workspace and an outsider see none of it.
    expect(
      (
        await call("post", `/payments/${live?.id ?? ""}/pdf`, ACCOUNTS)
          .send({})
          .expect(202)
      ).body.id,
    ).toBe(asked.body.id);
    const state = await call(
      "get",
      `/payments/${live?.id ?? ""}/pdf/${asked.body.id as string}`,
      EXEC,
    ).expect(200);
    expect(state.body.status).toBe("pending");
    expect(
      (await call("get", `/payments/${live?.id ?? ""}/pdf/${asked.body.id as string}/file`, EXEC).expect(409))
        .body.error.code,
    ).toBe("not_ready");
    await call("post", `/payments/${live?.id ?? ""}/pdf`, OUTSIDER)
      .send({})
      .expect(404);
    await call("post", `/payments/${live?.id ?? ""}/pdf`, UAE_ADMIN, "test-interiors")
      .send({})
      .expect(404);
    expect(
      (
        await call("post", `/payments/${taken?.id ?? ""}/pdf`, EXEC)
          .send({})
          .expect(409)
      ).body.error.code,
    ).toBe("payment_voided");
  });

  it("a credit note is laid out like its invoice, with what it takes back as amounts of more than nothing", async () => {
    const invoices = (await call("get", `/contracts/${contractId}/invoices`, EXEC).expect(200)).body
      .items as {
      id: string;
      status: string;
      number: string | null;
    }[];
    const credited = invoices.find((i) => i.status === "credited");
    const notes = (await call("get", `/invoices/${credited?.id ?? ""}/payments`, EXEC).expect(200)).body
      .credits as {
      id: string;
      number: string;
      totalMinor: number;
    }[];
    const part = notes.find((n) => n.totalMinor === -11800);
    const asked = await call("post", `/credit-notes/${part?.id ?? ""}/pdf`, EXEC)
      .send({ locale: "ta" })
      .expect(202);
    expect(asked.body).toMatchObject({
      locale: "ta",
      fileName: `${(part?.number ?? "").replace(/\//g, "-")}-ta.pdf`,
    });
    const row = await kept(asked.body.id as string);
    expect(row.kind).toBe("credit_note");
    expect(row.input.document).toMatchObject({
      kind: "credit_note",
      number: part?.number,
      against: { number: credited?.number, reason: "The loft was left out" },
      amounts: { taxableMinor: 10000, totalMinor: 11800 },
      upi: null,
      bank: null,
      buyer: { name: "Payment Sangeetha" },
    });
    const state = await call(
      "get",
      `/credit-notes/${part?.id ?? ""}/pdf/${asked.body.id as string}`,
      EXEC,
    ).expect(200);
    expect(state.body.fileName).toBe(asked.body.fileName);
    await call("post", `/credit-notes/${part?.id ?? ""}/pdf`, OUTSIDER)
      .send({})
      .expect(404);
    // A receipt's document is not reached through a credit note, nor the other way round.
    await call("get", `/payments/${part?.id ?? ""}/pdf/${asked.body.id as string}`, EXEC).expect(404);
  });
});

describe("what is due", () => {
  interface Row {
    id: string;
    number: string;
    status: string;
    clientName: string;
    projectName: string;
    outstandingMinor: number;
    dueNowMinor: number;
    daysOverdue: number;
    bucket: string;
  }
  const due = async (email: string, query = "", tenant = "blacker") =>
    (await call("get", `/invoices${query}`, email, tenant).expect(200)).body as {
      today: string;
      items: Row[];
      totals: {
        currency: string;
        bucket: string;
        count: number;
        outstandingMinor: number;
        dueNowMinor: number;
      }[];
    };

  it("lists the open invoices of the projects one can see, with their age and the totals per band", async () => {
    // A third milestone-1 invoice was raised above and is a draft; issue it dated 45 days back, due 38 days ago.
    const all = (await call("get", `/contracts/${contractId}/invoices`, ACCOUNTS).expect(200)).body.items as {
      id: string;
      status: string;
      kind: string;
    }[];
    const draft = all.find((i) => i.kind === "tax_invoice" && i.status === "draft")?.id ?? "";
    const old = await call("post", `/invoices/${draft}/issue`, ACCOUNTS)
      .send({ issueDate: day(-45), dueDate: day(-38) })
      .expect(200);
    await pay(ACCOUNTS, { amount: "72" }, draft).expect(201);

    const list = await due(ACCOUNTS);
    expect(list.today).toBe(today());
    const mine = list.items.filter((i) => i.projectName === "Payment 216/4");
    // The first invoice is paid and the second credited: only this one is open.
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      id: draft,
      number: old.body.number,
      status: "part_paid",
      clientName: "Payment Sangeetha",
      outstandingMinor: 40000,
      dueNowMinor: 40000,
      bucket: "d31_60",
    });
    expect(mine[0]?.daysOverdue).toBeGreaterThanOrEqual(37);
    expect(mine[0]?.daysOverdue).toBeLessThanOrEqual(39);
    const band = list.totals.find((t) => t.currency === "INR" && t.bucket === "d31_60");
    expect(band?.count).toBeGreaterThanOrEqual(1);
    expect(band?.outstandingMinor).toBeGreaterThanOrEqual(40000);
    // The totals are the rows, band by band.
    for (const t of list.totals) {
      const rows = list.items.filter((i) => i.bucket === t.bucket && i.outstandingMinor > 0);
      expect(rows.reduce((n, i) => n + i.outstandingMinor, 0)).toBe(t.outstandingMinor);
      expect(rows).toHaveLength(t.count);
    }
    // With the paid ones too.
    const everything = await due(ACCOUNTS, "?all=true");
    expect(
      everything.items
        .filter((i) => i.projectName === "Payment 216/4")
        .map((i) => i.status)
        .sort(),
    ).toEqual(["paid", "part_paid"]);
    await call("get", "/invoices?all=maybe", ACCOUNTS).expect(400);

    // Someone on the project sees it; someone who is not, and another workspace, do not.
    expect((await due(EXEC)).items.map((i) => i.id)).toContain(draft);
    expect((await due(OUTSIDER)).items.map((i) => i.id)).not.toContain(draft);
    expect((await due(UAE_ADMIN, "", "test-interiors")).items.map((i) => i.id)).not.toContain(draft);
  });
});

describe("money at a glance", () => {
  // As the tests above left it: 1,180.00 signed; 708.00 invoiced and paid; 472.00 invoiced and taken back in full;
  // 472.00 invoiced again, of which 72.00 is paid.
  const NOW = {
    currency: "INR",
    contracts: 1,
    valueMinor: 118000,
    invoicedMinor: 118000,
    toInvoiceMinor: 0,
    receivedMinor: 78000,
    outstandingMinor: 40000,
    heldMinor: 0,
    dueNowMinor: 40000,
  };

  it("says for a contract what it is worth, what was invoiced and received, and what is still to come", async () => {
    expect((await call("get", `/contracts/${contractId}/money`, ACCOUNTS).expect(200)).body).toEqual(NOW);
    // Someone on the project reads it; someone who is not, and another workspace, find nothing.
    await call("get", `/contracts/${contractId}/money`, EXEC).expect(200);
    await call("get", `/contracts/${contractId}/money`, OUTSIDER).expect(404);
    await call("get", `/contracts/${contractId}/money`, UAE_ADMIN, "test-interiors").expect(404);
    await call("get", "/contracts/not-an-id/money", ACCOUNTS).expect(400);
  });

  it("says the same for a project, of its signed contracts only", async () => {
    expect((await call("get", `/projects/${projectId}/money`, ACCOUNTS).expect(200)).body).toEqual({
      items: [NOW],
    });
    // A second contract of the project that is not signed yet is worth nothing here.
    const quote = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
    const quoteId = quote.body.id as string;
    await call("put", `/quotes/${quoteId}`, MANAGER)
      .send({
        title: "Kitchen works",
        issueDate: day(0),
        validUntil: day(15),
        rounding: "none",
        sections: [
          { title: "Kitchen", lines: [{ description: "Counter", kind: "lump_sum", amount: "500" }] },
        ],
      })
      .expect(200);
    await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
    await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
    const draft = await call("post", `/quotes/${quoteId}/contract`, MANAGER).send({}).expect(201);
    expect((await call("get", `/projects/${projectId}/money`, ACCOUNTS).expect(200)).body.items).toEqual([
      NOW,
    ]);
    // On its own it says what it would be worth.
    expect(
      (await call("get", `/contracts/${draft.body.id as string}/money`, ACCOUNTS).expect(200)).body,
    ).toMatchObject({ valueMinor: 59000, invoicedMinor: 0, toInvoiceMinor: 59000 });
    // Signed, it counts: 590.00 more to invoice.
    await call("post", `/contracts/${draft.body.id as string}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(200);
    expect((await call("get", `/projects/${projectId}/money`, ACCOUNTS).expect(200)).body.items).toEqual([
      { ...NOW, contracts: 2, valueMinor: 177000, toInvoiceMinor: 59000 },
    ]);
    await call("get", `/projects/${projectId}/money`, OUTSIDER).expect(404);
    await call("get", `/projects/${projectId}/money`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("is empty for a project without a signed contract", async () => {
    const client = await call("post", "/clients", MANAGER)
      .send({ kind: "individual", name: "Payment Nobody" })
      .expect(201);
    const project = await call("post", "/projects", MANAGER)
      .send({ name: "Payment empty", clientId: client.body.id })
      .expect(201);
    expect(
      (await call("get", `/projects/${project.body.id as string}/money`, ACCOUNTS).expect(200)).body,
    ).toEqual({ items: [] });
  });
});
