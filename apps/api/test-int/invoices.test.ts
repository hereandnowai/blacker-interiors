import { createHash } from "node:crypto";
import { DEFAULT_BILLING_SETTINGS, financialYearOf } from "@designos/config";
import { BLACKER_REFERENCE_QUOTE, BLACKER_REFERENCE_TOTALS } from "@designos/db";
import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

/** Stands in for the worker's queue and the object store. */
const queued: { name: string; data: Record<string, unknown> }[] = [];
const queue: JobQueue = {
  enqueue: (name, data) => {
    queued.push({ name, data });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const store = createMemoryStore();

let h: Harness;
const OWNER = "inv-owner@blacker.example";
const MANAGER = "inv-manager@blacker.example";
const ACCOUNTS = "inv-accounts@blacker.example";
const EXEC = "inv-exec@blacker.example";
const DESIGNER = "inv-designer@blacker.example";
const OUTSIDER = "inv-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
let projectId = "";

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
/** "Today" in India, where the workspace is. */
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const plus = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const BILLING = {
  ...DEFAULT_BILLING_SETTINGS,
  taxNumber: "33AABCU9603R1ZM",
  serviceCode: "995473",
  upi: { address: "blacker@okbank", payeeName: "Blacker Interiors" },
  dueDays: 10,
};
interface Amounts {
  groups: {
    rate: string | null;
    taxableMinor: number;
    components: { name: string; amountMinor: number }[];
  }[];
  taxableMinor: number;
  taxMinor: number;
  roundingMinor: number;
  totalMinor: number;
}

/** A signed contract on the project, from a quote with this content. */
async function signedContract(content: Record<string, unknown>, sign = true): Promise<string> {
  const made = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
  const id = made.body.id as string;
  await call("put", `/quotes/${id}`, MANAGER)
    .send({ ...content, issueDate: day(0), validUntil: day(15) })
    .expect(200);
  await call("post", `/quotes/${id}/issue`, MANAGER).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${id}/accept`, MANAGER).send({ version: 1 }).expect(200);
  const contract = await call("post", `/quotes/${id}/contract`, MANAGER).send({}).expect(201);
  const contractId = contract.body.id as string;
  if (sign)
    await call("post", `/contracts/${contractId}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(200);
  return contractId;
}
const raise = (contractId: string, milestone: number, kind = "tax_invoice", email = ACCOUNTS) =>
  call("post", `/contracts/${contractId}/invoices`, email).send({ milestone, kind });

beforeAll(async () => {
  h = await startApp({
    configure: (b) => b.overrideProvider(JOB_QUEUE).useValue(queue).overrideProvider(STORAGE).useValue(store),
  });
  await h.addUser(OWNER, "Olga Owner", "blacker", "owner_admin");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ACCOUNTS, "Anil Accounts", "blacker", "accounts");
  const exec = await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  const designer = await h.addUser(DESIGNER, "Dina Designer", "blacker", "designer");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: "Invoice Sangeetha" })
    .expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: "Invoice 216/4", clientId: client.body.id })
    .expect(201);
  projectId = project.body.id as string;
  for (const userId of [exec, designer])
    await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId }).expect(200);
  await call("put", "/billing-settings", OWNER).send(BILLING).expect(200);
});

afterAll(async () => {
  // Leave the workspace's settings as they were for whoever comes next.
  await call("put", "/billing-settings", OWNER).send(DEFAULT_BILLING_SETTINGS).expect(200);
  await h.close();
});

describe("the invoices of the reference estimate (exit criterion 1)", () => {
  let contractId = "";
  const ids: string[] = [];

  it("are raised for each milestone of the signed contract, and add up to it to the last paisa", async () => {
    contractId = await signedContract(BLACKER_REFERENCE_QUOTE);
    const contract = await call("get", `/contracts/${contractId}`, ACCOUNTS).expect(200);
    expect(contract.body.totalMinor).toBe(BLACKER_REFERENCE_TOTALS.payableMinor); // 21,27,968.00
    const value = contract.body.value as Amounts;

    const invoices: Amounts[] = [];
    for (const milestone of [0, 1, 2]) {
      const made = await raise(contractId, milestone).expect(201);
      ids.push(made.body.id as string);
      expect(made.body).toMatchObject({
        kind: "tax_invoice",
        status: "draft",
        number: null,
        contractId,
        milestone,
        currency: "INR",
        issueDate: null,
        details: null,
        upiUri: null,
        actions: ["issue", "delete"],
      });
      invoices.push(made.body.amounts as Amounts);
    }
    // Each invoice is what the payment schedule printed for its milestone: 60, 30 and 10 percent.
    expect(invoices.map((i) => i.totalMinor)).toEqual([127678080, 63839040, 21279680]);
    const sum = (pick: (a: Amounts) => number): number => invoices.reduce((n, a) => n + pick(a), 0);
    const tax = (a: Amounts, name: string): number =>
      a.groups.flatMap((g) => g.components).find((c) => c.name === name)?.amountMinor ?? 0;
    // Every column adds up to the contract's: the taxable amount, each tax, the rounding and the total.
    expect(sum((a) => a.totalMinor)).toBe(212796800);
    expect(sum((a) => a.taxableMinor)).toBe(value.taxableMinor);
    expect(sum((a) => a.taxableMinor)).toBe(180336250);
    expect(sum((a) => tax(a, "CGST"))).toBe(tax(value, "CGST"));
    expect(sum((a) => tax(a, "SGST"))).toBe(tax(value, "SGST"));
    expect(sum((a) => tax(a, "CGST")) + sum((a) => tax(a, "SGST"))).toBe(value.taxMinor);
    expect(sum((a) => a.roundingMinor)).toBe(value.roundingMinor);
    // And each invoice adds up by itself.
    for (const a of invoices) expect(a.taxableMinor + a.taxMinor + a.roundingMinor).toBe(a.totalMinor);
    const first = await call("get", `/invoices/${ids[0] ?? ""}`, ACCOUNTS).expect(200);
    expect(first.body.label).toBe(contract.body.schedule[0].label);
    expect(first.body.amountInWords).toBe(
      "Twelve lakh seventy-six thousand seven hundred and eighty rupees and eighty paise only",
    );
  });

  it("get consecutive numbers of the financial year when issued, and say who, to whom and how to pay", async () => {
    const year = financialYearOf(today(), 4);
    const issued = await call("post", `/invoices/${ids[0] ?? ""}/issue`, ACCOUNTS)
      .send({})
      .expect(200);
    expect(issued.body.number).toMatch(new RegExp(`^INV/${year}/\\d{4}$`));
    expect(issued.body).toMatchObject({
      status: "issued",
      issueDate: today(),
      dueDate: plus(today(), 10),
      actions: [],
      details: {
        seller: { name: "Blacker Interiors", taxNumber: "33AABCU9603R1ZM" },
        buyer: { name: "Invoice Sangeetha", lines: [], taxNumber: null },
        placeOfSupply: "TN",
        serviceCode: "995473",
        upi: { address: "blacker@okbank", payeeName: "Blacker Interiors" },
        bank: null,
      },
      history: { createdBy: "Anil Accounts", issuedBy: "Anil Accounts" },
    });
    expect(issued.body.details.contractNumber).toMatch(/^[A-Z0-9]+-\d{4}-\d{4}$/);
    // What the QR code will hold: the firm's UPI ID, the invoice's amount, and its number as the reference.
    const uri = issued.body.upiUri as string;
    expect(
      uri.startsWith("upi://pay?pa=blacker%40okbank&pn=Blacker%20Interiors&am=1276780.80&cu=INR&tr=INV"),
    ).toBe(true);
    const second = await call("post", `/invoices/${ids[1] ?? ""}/issue`, ACCOUNTS)
      .send({
        issueDate: today(),
        dueDate: plus(today(), 30),
        buyerTaxNumber: "33aaacb1234c1z5",
        notes: "Thank you.",
      })
      .expect(200);
    expect(Number((second.body.number as string).slice(-4))).toBe(
      Number((issued.body.number as string).slice(-4)) + 1,
    );
    expect(second.body).toMatchObject({ dueDate: plus(today(), 30), notes: "Thank you." });
    expect(second.body.details.buyer.taxNumber).toBe("33AAACB1234C1Z5");

    // The settings change afterwards: an issued invoice still says what it said.
    await call("put", "/billing-settings", OWNER)
      .send({ ...BILLING, taxNumber: "33ZZZZZ0000Z1Z0", upi: null })
      .expect(200);
    const kept = await call("get", `/invoices/${ids[0] ?? ""}`, EXEC).expect(200);
    expect(kept.body.details.seller.taxNumber).toBe("33AABCU9603R1ZM");
    expect(kept.body.upiUri).toBe(uri);
    await call("put", "/billing-settings", OWNER).send(BILLING).expect(200);
  });

  it("are not dated ahead, not due before they are issued, and issued once", async () => {
    const draft = ids[2] ?? "";
    const ahead = await call("post", `/invoices/${draft}/issue`, ACCOUNTS)
      .send({ issueDate: day(3) })
      .expect(409);
    expect(ahead.body.error.code).toBe("issue_in_future");
    const early = await call("post", `/invoices/${draft}/issue`, ACCOUNTS)
      .send({ issueDate: today(), dueDate: plus(today(), -1) })
      .expect(409);
    expect(early.body.error.code).toBe("due_before_issue");
    await call("post", `/invoices/${draft}/issue`, ACCOUNTS).send({ buyerTaxNumber: "x" }).expect(400);
    // A prefix that would make the number too long is refused before a number is used up.
    await call("put", "/billing-settings", OWNER)
      .send({ ...BILLING, prefixes: { ...BILLING.prefixes, tax_invoice: "INVOIC" } })
      .expect(200);
    const long = await call("post", `/invoices/${draft}/issue`, ACCOUNTS).send({}).expect(409);
    expect(long.body.error.code).toBe("number_too_long");
    await call("put", "/billing-settings", OWNER).send(BILLING).expect(200);
    const before = await call("get", `/invoices/${ids[1] ?? ""}`, ACCOUNTS).expect(200);
    const third = await call("post", `/invoices/${draft}/issue`, ACCOUNTS).send({}).expect(200);
    // No number was lost on the refused attempts.
    expect(Number((third.body.number as string).slice(-4))).toBe(
      Number((before.body.number as string).slice(-4)) + 1,
    );
    const twice = await call("post", `/invoices/${draft}/issue`, ACCOUNTS).send({}).expect(409);
    expect(twice.body.error.code).toBe("invoice_wrong_state");
    // An issued tax invoice is neither removed nor cancelled: it is taken back with a credit note.
    expect((await call("delete", `/invoices/${draft}`, ACCOUNTS).expect(409)).body.error.code).toBe(
      "invoice_wrong_state",
    );
    const cancel = await call("post", `/invoices/${draft}/cancel`, ACCOUNTS)
      .send({ reason: "Mistake" })
      .expect(409);
    expect(cancel.body.error.code).toBe("needs_credit_note");

    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='invoice' AND entity_id=$1 ORDER BY created_at",
      [ids[0]],
    );
    expect(audit.rows.map((r) => (r.action as string).split(" ")[0])).toEqual(["POST", "POST"]);
  });

  it("are printed once issued: the PDF holds what was fixed that day, and the UPI text for its QR code", async () => {
    const id = ids[0] ?? "";
    const asked = await call("post", `/invoices/${id}/pdf`, EXEC).send({}).expect(202);
    const documentId = asked.body.id as string;
    expect(asked.body).toMatchObject({ status: "pending", locale: "en" });
    expect(asked.body.fileName).toMatch(/^INV-\d\d-\d\d-\d{4}-en\.pdf$/);
    expect(queued.at(-1)).toEqual({
      name: "document-pdf",
      data: { tenantId: expect.any(String), documentId },
    });
    // Asked again: the same document, and no second job.
    const jobs = queued.length;
    expect((await call("post", `/invoices/${id}/pdf`, ACCOUNTS).send({}).expect(202)).body.id).toBe(
      documentId,
    );
    expect(queued).toHaveLength(jobs);
    const kept = (await h.pool.query("SELECT kind, input FROM app.documents WHERE id=$1", [documentId]))
      .rows[0] as {
      kind: string;
      input: { document: Record<string, unknown> };
    };
    expect(kept.kind).toBe("invoice");
    expect(kept.input.document).toMatchObject({
      kind: "tax_invoice",
      issueDate: today(),
      currency: "INR",
      seller: { taxNumber: "33AABCU9603R1ZM" },
      buyer: { name: "Invoice Sangeetha", taxNumber: null },
      placeOfSupply: "TN",
      serviceCode: "995473",
      amounts: { totalMinor: 127678080 },
      amountInWords: "Twelve lakh seventy-six thousand seven hundred and eighty rupees and eighty paise only",
      upi: { address: "blacker@okbank" },
      bank: null,
    });
    expect((kept.input.document.upi as { uri: string }).uri).toContain("am=1276780.80");
    expect((kept.input.document.letterhead as { name: string }).name).toBe("Blacker Interiors");

    // What the worker does: store the file and say so. Then it is downloaded, checked against its checksum.
    const bytes = Buffer.from("%PDF-1.7 an invoice");
    const row = (await h.pool.query("SELECT tenant_id FROM app.documents WHERE id=$1", [documentId]))
      .rows[0] as {
      tenant_id: string;
    };
    const key = `tenants/${row.tenant_id}/invoices/${id}/${documentId}.pdf`;
    await store.put(key, bytes, "application/pdf");
    await h.pool.query(
      "UPDATE app.documents SET status='ready', object_key=$2, sha256=$3, bytes=$4, pages=1 WHERE id=$1",
      [documentId, key, createHash("sha256").update(bytes).digest("hex"), bytes.length],
    );
    expect((await call("get", `/invoices/${id}/pdf/${documentId}`, EXEC).expect(200)).body.status).toBe(
      "ready",
    );
    const file = await call("get", `/invoices/${id}/pdf/${documentId}/file`, EXEC).buffer(true).expect(200);
    expect(file.headers["content-type"]).toBe("application/pdf");
    expect(Buffer.compare(file.body as Buffer, bytes)).toBe(0);
    await call("get", `/invoices/${ids[1] ?? ""}/pdf/${documentId}/file`, EXEC).expect(404);
    await call("get", `/invoices/${id}/pdf/${documentId}/file`, OUTSIDER).expect(404);
    await call("get", `/invoices/${id}/pdf/${documentId}/file`, DESIGNER).expect(403);
    // Another language is another document, with the amount in that language's words.
    const tamil = await call("post", `/invoices/${id}/pdf`, EXEC).send({ locale: "ta" }).expect(202);
    expect(tamil.body.id).not.toBe(documentId);
  });

  it("are listed for the contract and the project, for those who may see them", async () => {
    const ofContract = await call("get", `/contracts/${contractId}/invoices`, EXEC).expect(200);
    expect((ofContract.body.items as { status: string }[]).map((i) => i.status)).toEqual([
      "issued",
      "issued",
      "issued",
    ]);
    const ofProject = await call("get", `/projects/${projectId}/invoices`, ACCOUNTS).expect(200);
    expect(
      (ofProject.body.items as { contractId: string }[]).filter((i) => i.contractId === contractId),
    ).toHaveLength(3);
    // Sales reads the invoices of their own projects and raises none; a designer does not read them at all.
    await raise(contractId, 0, "proforma", EXEC).expect(403);
    await call("get", `/contracts/${contractId}/invoices`, DESIGNER).expect(403);
    await call("get", `/invoices/${ids[0] ?? ""}`, DESIGNER).expect(403);
    await call("get", `/invoices/${ids[0] ?? ""}`, OUTSIDER).expect(404);
    await call("get", `/projects/${projectId}/invoices`, OUTSIDER).expect(404);
    await call("get", `/invoices/${ids[0] ?? ""}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("post", `/invoices/${ids[0] ?? ""}/issue`, UAE_ADMIN, "test-interiors")
      .send({})
      .expect(404);
  });
});

describe("raising invoices", () => {
  const simple = {
    title: "Bedroom works",
    rounding: "none",
    schedule: [
      { label: "Advance", percent: "60" },
      { label: "On handover", percent: "40" },
    ],
    sections: [{ title: "Bedroom", lines: [{ description: "Wardrobe", kind: "lump_sum", amount: "1000" }] }],
  };

  it("needs a signed contract and a line of its schedule, once per kind", async () => {
    const unsigned = await signedContract(simple, false);
    expect((await raise(unsigned, 0).expect(409)).body.error.code).toBe("contract_not_signed");
    const contractId = await signedContract(simple);
    expect((await raise(contractId, 2).expect(400)).body.error.code).toBe("no_such_milestone");
    await raise(contractId, 0, "receipt").expect(400);
    const first = await raise(contractId, 0, "tax_invoice", MANAGER).expect(201);
    expect(first.body).toMatchObject({ label: "Advance", totalMinor: 70800 });
    // A draft is not printed.
    const early = await call("post", `/invoices/${first.body.id as string}/pdf`, ACCOUNTS)
      .send({})
      .expect(409);
    expect(early.body.error.code).toBe("invoice_not_issued");
    expect((await raise(contractId, 0).expect(409)).body.error.code).toBe("invoice_exists");
    // A draft is removed without a trace; the milestone can be invoiced again.
    await call("delete", `/invoices/${first.body.id as string}`, EXEC).expect(403);
    await call("delete", `/invoices/${first.body.id as string}`, ACCOUNTS).expect(200);
    await call("get", `/invoices/${first.body.id as string}`, ACCOUNTS).expect(404);
    await raise(contractId, 0).expect(201);
  });

  it("a proforma asks for money in a series of its own, and can be cancelled", async () => {
    const contractId = await signedContract(simple);
    const proforma = await raise(contractId, 0, "proforma").expect(201);
    const id = proforma.body.id as string;
    // A proforma and the tax invoice of the same milestone stand side by side.
    await raise(contractId, 0).expect(201);
    const early = await call("post", `/invoices/${id}/cancel`, ACCOUNTS)
      .send({ reason: "Not yet" })
      .expect(409);
    expect(early.body.error.code).toBe("invoice_wrong_state");
    const issued = await call("post", `/invoices/${id}/issue`, ACCOUNTS).send({}).expect(200);
    expect(issued.body.number).toMatch(/^PI\/\d\d-\d\d\/\d{4}$/);
    expect(issued.body.actions).toEqual(["cancel"]);
    await call("post", `/invoices/${id}/cancel`, ACCOUNTS).send({}).expect(400);
    const cancelled = await call("post", `/invoices/${id}/cancel`, ACCOUNTS)
      .send({ reason: "The client pays the whole amount at once" })
      .expect(200);
    expect(cancelled.body).toMatchObject({
      status: "cancelled",
      number: issued.body.number,
      actions: [],
      history: { cancelledBy: "Anil Accounts", cancelReason: "The client pays the whole amount at once" },
    });
    // Nor is a cancelled one.
    expect((await call("post", `/invoices/${id}/pdf`, ACCOUNTS).send({}).expect(409)).body.error.code).toBe(
      "invoice_cancelled",
    );
    // Its number stays used; the milestone can get another proforma.
    const again = await raise(contractId, 0, "proforma").expect(201);
    const next = await call("post", `/invoices/${again.body.id as string}/issue`, ACCOUNTS)
      .send({})
      .expect(200);
    expect(Number((next.body.number as string).slice(-4))).toBe(
      Number((issued.body.number as string).slice(-4)) + 1,
    );
  });

  it("a contract without a schedule is invoiced in one", async () => {
    const contractId = await signedContract({ ...simple, schedule: [] });
    const whole = await raise(contractId, 0).expect(201);
    expect(whole.body).toMatchObject({ label: "Bedroom works", totalMinor: 118000 });
    expect((await raise(contractId, 1).expect(400)).body.error.code).toBe("no_such_milestone");
  });

  it("with a retention, each invoice holds back its share until the retention is released at handover", async () => {
    // 1,180.00 in two parts, of which the contract holds back 5%: 59.00 in all.
    const contractId = await signedContract(simple, false);
    await call("patch", `/contracts/${contractId}`, MANAGER).send({ retentionPercent: "5" }).expect(200);
    await call("post", `/contracts/${contractId}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(200);
    const first = await raise(contractId, 0).expect(201);
    const second = await raise(contractId, 1).expect(201);
    expect(first.body).toMatchObject({ totalMinor: 70800, retentionHeldMinor: 3540, payableNowMinor: 67260 });
    expect(second.body).toMatchObject({
      totalMinor: 47200,
      retentionHeldMinor: 2360,
      payableNowMinor: 44840,
    });
    const id = first.body.id as string;
    const issued = await call("post", `/invoices/${id}/issue`, ACCOUNTS).send({}).expect(200);
    // The QR code asks for what is to be paid now, not for the part that is held back.
    expect(issued.body.upiUri).toContain("am=672.60");
    const asked = await call("post", `/invoices/${id}/pdf`, ACCOUNTS).send({}).expect(202);
    const kept = (await h.pool.query("SELECT input FROM app.documents WHERE id=$1", [asked.body.id]))
      .rows[0] as {
      input: { document: { retention: unknown; amounts: { totalMinor: number } } };
    };
    expect(kept.input.document.retention).toEqual({ heldMinor: 3540, payableNowMinor: 67260 });
    expect(kept.input.document.amounts.totalMinor).toBe(70800); // the tax invoice is still for the whole amount

    const before = await call("get", `/invoices/${id}/payments`, ACCOUNTS).expect(200);
    expect(before.body).toMatchObject({
      outstandingMinor: 70800,
      retentionHeldMinor: 3540,
      dueNowMinor: 67260,
    });
    const paid = await call("post", `/invoices/${id}/payments`, ACCOUNTS)
      .send({ amount: "672.60", method: "upi", paidOn: today() })
      .expect(201);
    // What is still outstanding is exactly what is held back: nothing is due until handover.
    expect(paid.body).toMatchObject({ status: "part_paid", outstandingMinor: 3540, dueNowMinor: 0 });
    // The contract at a glance says the same: the second invoice is a draft and counts for nothing yet.
    const held = {
      currency: "INR",
      contracts: 1,
      valueMinor: 118000,
      invoicedMinor: 70800,
      toInvoiceMinor: 47200,
      receivedMinor: 67260,
      outstandingMinor: 3540,
      heldMinor: 3540,
      dueNowMinor: 0,
    };
    expect((await call("get", `/contracts/${contractId}/money`, ACCOUNTS).expect(200)).body).toEqual(held);

    // Handover: someone who may approve contracts releases the retention, once.
    expect((await call("get", `/contracts/${contractId}`, MANAGER).expect(200)).body.actions).toContain(
      "release",
    );
    await call("post", `/contracts/${contractId}/release-retention`, ACCOUNTS).expect(403);
    const released = await call("post", `/contracts/${contractId}/release-retention`, MANAGER).expect(200);
    expect(released.body.history.retentionReleasedBy).toBe("Mani Manager");
    expect(released.body.history.retentionReleasedAt).not.toBeNull();
    expect(released.body.actions).not.toContain("release");
    const twice = await call("post", `/contracts/${contractId}/release-retention`, MANAGER).expect(409);
    expect(twice.body.error.code).toBe("nothing_to_release");
    const after = await call("get", `/invoices/${id}/payments`, ACCOUNTS).expect(200);
    expect(after.body).toMatchObject({ outstandingMinor: 3540, retentionHeldMinor: 0, dueNowMinor: 3540 });
    expect((await call("get", `/contracts/${contractId}/money`, ACCOUNTS).expect(200)).body).toEqual({
      ...held,
      heldMinor: 0,
      dueNowMinor: 3540,
    });
    expect((await call("get", `/invoices/${id}`, ACCOUNTS).expect(200)).body).toMatchObject({
      retentionHeldMinor: 0,
      payableNowMinor: 70800,
    });
    const list = (await call("get", `/contracts/${contractId}/invoices`, ACCOUNTS).expect(200)).body
      .items as {
      retentionHeldMinor: number;
    }[];
    expect(list.map((i) => i.retentionHeldMinor)).toEqual([0, 0]);

    // A contract that holds nothing back has nothing to release.
    const plain = await signedContract(simple);
    expect((await call("get", `/contracts/${plain}`, MANAGER).expect(200)).body.actions).not.toContain(
      "release",
    );
    await call("post", `/contracts/${plain}/release-retention`, MANAGER).expect(409);
    expect((await raise(plain, 0).expect(201)).body).toMatchObject({
      retentionHeldMinor: 0,
      payableNowMinor: 70800,
    });
  });

  it("the UAE workspace invoices in dirhams with VAT, numbered by the calendar year (exit criterion 2)", async () => {
    const uae = (method: "get" | "post" | "put", path: string) =>
      call(method, path, UAE_ADMIN, "test-interiors");
    const client = await uae("post", "/clients")
      .send({ kind: "individual", name: "Invoice Fatima" })
      .expect(201);
    const project = await uae("post", "/projects")
      .send({ name: "Invoice villa", clientId: client.body.id })
      .expect(201);
    const quote = await uae("post", `/projects/${project.body.id as string}/quotes`)
      .send({})
      .expect(201);
    const quoteId = quote.body.id as string;
    await uae("put", `/quotes/${quoteId}`)
      .send({
        title: "Villa works",
        issueDate: day(0),
        validUntil: day(15),
        rounding: "none",
        schedule: [
          { label: "On signing", percent: "33.3333" },
          { label: "Midway", percent: "33.3333" },
          { label: "On handover", percent: "33.3334" },
        ],
        sections: [
          { title: "Majlis", lines: [{ description: "Joinery", kind: "lump_sum", amount: "1000" }] },
        ],
      })
      .expect(200);
    await uae("post", `/quotes/${quoteId}/issue`).send({ version: 1 }).expect(200);
    await uae("post", `/quotes/${quoteId}/accept`).send({ version: 1 }).expect(200);
    const contract = await uae("post", `/quotes/${quoteId}/contract`).send({}).expect(201);
    const contractId = contract.body.id as string;
    await uae("post", `/contracts/${contractId}/sign`).send({ signedByName: "Fatima" }).expect(200);
    const parts: Amounts[] = [];
    let last = "";
    for (const milestone of [0, 1, 2]) {
      const made = await uae("post", `/contracts/${contractId}/invoices`)
        .send({ milestone, kind: "tax_invoice" })
        .expect(201);
      parts.push(made.body.amounts as Amounts);
      last = made.body.id as string;
    }
    // 1,050.00 in three parts that cannot be equal: the odd fils go where the largest remainders are.
    expect(parts.map((p) => p.totalMinor).sort()).toEqual([35000, 35000, 35000]);
    expect(parts.reduce((n, p) => n + p.taxableMinor, 0)).toBe(100000);
    expect(parts.reduce((n, p) => n + p.taxMinor, 0)).toBe(5000);
    for (const p of parts) expect(p.taxableMinor + p.taxMinor + p.roundingMinor).toBe(p.totalMinor);
    const issued = await uae("post", `/invoices/${last}/issue`).send({}).expect(200);
    expect(issued.body.number).toMatch(/^INV\/\d{4}\/\d{4}$/);
    expect(issued.body).toMatchObject({ currency: "AED", upiUri: null });
    expect(issued.body.details.seller.taxNumber).toBeNull();
    expect(issued.body.amounts.groups[0].components[0].name).toBe("VAT");
    await call("get", `/invoices/${last}`, ACCOUNTS).expect(404);
  });
});
