import { createHash } from "node:crypto";
import { DEFAULT_BILLING_SETTINGS } from "@designos/config";
import { BLACKER_REFERENCE_QUOTE, BLACKER_REFERENCE_TOTALS, finishDocument, type Db } from "@designos/db";
import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import type { RateLimiter } from "../src/public/rate-limiter.js";
import { DB, JOB_QUEUE, RATE_LIMITER, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

/** Stands in for the worker's queue, the object store and the rate limiter. */
const queue: JobQueue = { enqueue: () => Promise.resolve(), close: () => Promise.resolve() };
const store = createMemoryStore();
const limiter: RateLimiter = { hit: () => Promise.resolve(true), once: () => Promise.resolve(true) };

let h: Harness;
let db: Db;
let tenantId = "";
const RUN = String(Date.now()).slice(-6);
const OWNER = `pp-owner-${RUN}@blacker.example`;
const MANAGER = `pp-manager-${RUN}@blacker.example`;
const ACCOUNTS = `pp-accounts-${RUN}@blacker.example`;
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
/** "Today" in India, where the workspace is. */
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const call = (method: "get" | "post" | "put", path: string, email: string) =>
  h.http()[method](`/t/blacker${path}`).set("Host", PLATFORM).set(h.as(email));
const portal = (path: string, secret?: string) => {
  const req = h.http().get(`/t/blacker/public/portal${path}`).set("Host", PLATFORM);
  return secret ? req.set("x-portal-session", secret) : req;
};
async function signIn(clientId: string): Promise<string> {
  const token = (await call("post", `/clients/${clientId}/portal-links`, MANAGER).send().expect(201)).body
    .token as string;
  const res = await h
    .http()
    .post("/t/blacker/public/portal/sessions")
    .set("Host", PLATFORM)
    .send({ token })
    .expect(201);
  return res.body.secret as string;
}
async function clientWithProject(name: string): Promise<{ clientId: string; projectId: string }> {
  const client = await call("post", "/clients", MANAGER).send({ kind: "individual", name }).expect(201);
  const project = await call("post", "/projects", MANAGER)
    .send({ name: `${name}'s home`, clientId: client.body.id })
    .expect(201);
  return { clientId: client.body.id as string, projectId: project.body.id as string };
}

let asha = { clientId: "", projectId: "" };
let ravi = { clientId: "", projectId: "" };
let ashaSecret = "";
let raviSecret = "";
let quoteId = "";
let draftQuoteId = "";
let invoiceId = "";
let draftInvoiceId = "";
let invoiceTotal = 0;

beforeAll(async () => {
  h = await startApp({
    configure: (b) =>
      b
        .overrideProvider(JOB_QUEUE)
        .useValue(queue)
        .overrideProvider(STORAGE)
        .useValue(store)
        .overrideProvider(RATE_LIMITER)
        .useValue(limiter),
  });
  db = h.app.get<Db>(DB);
  tenantId = (await h.pool.query("SELECT id FROM platform.tenants WHERE slug = 'blacker'")).rows[0]
    .id as string;
  await h.addUser(OWNER, "Olga Owner", "blacker", "owner_admin");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ACCOUNTS, "Anil Accounts", "blacker", "accounts");
  await call("put", "/billing-settings", OWNER)
    .send({
      ...DEFAULT_BILLING_SETTINGS,
      taxNumber: "33AABCU9603R1ZM",
      serviceCode: "995473",
      upi: { address: "blacker@okbank", payeeName: "Blacker Interiors" },
      dueDays: 10,
    })
    .expect(200);
  asha = await clientWithProject(`Asha Home ${RUN}`);
  ravi = await clientWithProject(`Ravi Home ${RUN}`);

  // Asha's project: a quote that was issued and accepted, a signed contract, a first invoice issued and partly
  // paid; and beside them a quote and an invoice that are still drafts inside the firm.
  const made = await call("post", `/projects/${asha.projectId}/quotes`, MANAGER).send({}).expect(201);
  quoteId = made.body.id as string;
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({ ...BLACKER_REFERENCE_QUOTE, issueDate: day(0), validUntil: day(15) })
    .expect(200);
  await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
  const contract = await call("post", `/quotes/${quoteId}/contract`, MANAGER).send({}).expect(201);
  await call("post", `/contracts/${contract.body.id as string}/sign`, MANAGER)
    .send({ signedByName: "Asha" })
    .expect(200);
  draftQuoteId = (await call("post", `/projects/${asha.projectId}/quotes`, MANAGER).send({}).expect(201)).body
    .id as string;
  const raise = (milestone: number) =>
    call("post", `/contracts/${contract.body.id as string}/invoices`, ACCOUNTS).send({
      milestone,
      kind: "tax_invoice",
    });
  invoiceId = (await raise(0).expect(201)).body.id as string;
  const issued = await call("post", `/invoices/${invoiceId}/issue`, ACCOUNTS).send({}).expect(200);
  invoiceTotal = issued.body.totalMinor as number;
  await call("post", `/invoices/${invoiceId}/payments`, ACCOUNTS)
    .send({ amount: "1000", method: "upi", paidOn: today(), reference: `UTR${RUN}` })
    .expect(201);
  draftInvoiceId = (await raise(1).expect(201)).body.id as string;

  ashaSecret = await signIn(asha.clientId);
  raviSecret = await signIn(ravi.clientId);
});

afterAll(async () => {
  await call("put", "/billing-settings", OWNER).send(DEFAULT_BILLING_SETTINGS).expect(200);
  await h.close();
});

describe("a client looks at their project in the portal", () => {
  it("sees the quote that went out to them and their invoice with what is still to pay, never a draft", async () => {
    const seen = (await portal(`/projects/${asha.projectId}`, ashaSecret).expect(200)).body;
    expect(seen.project).toMatchObject({ id: asha.projectId, name: `Asha Home ${RUN}'s home` });
    expect(seen.quotes).toHaveLength(1);
    expect(seen.quotes[0]).toMatchObject({
      id: quoteId,
      versionNo: 1,
      status: "accepted",
      currency: "INR",
      // The figure that was kept when the quote was issued: 21,27,968.00.
      amountMinor: BLACKER_REFERENCE_TOTALS.payableMinor,
      issueDate: day(0),
      pdf: false,
    });
    expect(seen.quotes.map((q: { id: string }) => q.id)).not.toContain(draftQuoteId);
    expect(seen.invoices).toHaveLength(1);
    expect(seen.invoices[0]).toMatchObject({
      id: invoiceId,
      currency: "INR",
      totalMinor: invoiceTotal,
      paidMinor: 100_000,
      creditedMinor: 0,
      outstandingMinor: invoiceTotal - 100_000,
      pdf: false,
    });
    expect(seen.invoices[0].number).toMatch(/^INV\//);
    expect(seen.invoices.map((i: { id: string }) => i.id)).not.toContain(draftInvoiceId);
    // The same figures as the firm's own list of what is due.
    const due = (await call("get", "/invoices?all=true", ACCOUNTS).expect(200)).body.items.find(
      (i: { id: string }) => i.id === invoiceId,
    );
    expect(seen.invoices[0].outstandingMinor).toBe(due.outstandingMinor);
    expect(seen.invoices[0].dueNowMinor).toBe(due.dueNowMinor);
  });

  it("downloads a PDF only once it has been printed, and gets exactly what was stored", async () => {
    const quotePdf = `/projects/${asha.projectId}/quotes/${quoteId}/pdf`;
    const invoicePdf = `/projects/${asha.projectId}/invoices/${invoiceId}/pdf`;
    expect((await portal(quotePdf, ashaSecret).expect(409)).body.error.code).toBe("not_ready");
    expect((await portal(invoicePdf, ashaSecret).expect(409)).body.error.code).toBe("not_ready");

    // Staff ask for the two PDFs; the printer (stood in for) stores them.
    const quoteDoc = (
      await call("post", `/quotes/${quoteId}/pdf`, MANAGER).send({ version: 1, locale: "en" }).expect(202)
    ).body.id as string;
    const quoteBytes = Buffer.from(`%PDF-1.7 quote ${RUN}`);
    const quoteKey = `tenants/${tenantId}/quotes/${quoteId}/${quoteDoc}.pdf`;
    await store.put(quoteKey, quoteBytes, "application/pdf");
    await h.pool.query(
      "UPDATE app.quote_documents SET status='ready', object_key=$2, sha256=$3, bytes=$4, pages=2 WHERE id=$1",
      [quoteDoc, quoteKey, sha(quoteBytes), quoteBytes.length],
    );
    const invoiceDoc = (
      await call("post", `/invoices/${invoiceId}/pdf`, ACCOUNTS).send({ locale: "en" }).expect(202)
    ).body.id as string;
    const invoiceBytes = Buffer.from(`%PDF-1.7 invoice ${RUN}`);
    const invoiceKey = `tenants/${tenantId}/documents/${invoiceDoc}.pdf`;
    await store.put(invoiceKey, invoiceBytes, "application/pdf");
    await db.withTenant(tenantId, (tx) =>
      finishDocument(tx, {
        id: invoiceDoc,
        objectKey: invoiceKey,
        sha256: sha(invoiceBytes),
        bytes: invoiceBytes.length,
        pages: 1,
      }),
    );

    const seen = (await portal(`/projects/${asha.projectId}`, ashaSecret).expect(200)).body;
    expect(seen.quotes[0].pdf).toBe(true);
    expect(seen.invoices[0].pdf).toBe(true);
    const quote = await portal(quotePdf, ashaSecret).expect(200);
    expect(quote.headers["content-type"]).toBe("application/pdf");
    expect(quote.headers["content-disposition"]).toMatch(
      /^attachment; filename="[A-Za-z0-9._-]+-v1-en\.pdf"$/,
    );
    expect(Buffer.from(quote.body as Buffer).equals(quoteBytes)).toBe(true);
    const invoice = await portal(`${invoicePdf}?locale=ta`, ashaSecret).expect(200);
    expect(Buffer.from(invoice.body as Buffer).equals(invoiceBytes)).toBe(true);

    // A file that is not what was stored is not handed out.
    await store.put(quoteKey, Buffer.from("%PDF-1.7 something else"), "application/pdf");
    await portal(quotePdf, ashaSecret).expect(409);
    await store.put(quoteKey, quoteBytes, "application/pdf");
  });

  it("is told how to pay what is due now: a UPI request for exactly that amount, with the invoice as its reference", async () => {
    const pay = `/projects/${asha.projectId}/invoices/${invoiceId}/pay`;
    const seen = (await portal(pay, ashaSecret).expect(200)).body;
    const due = (await call("get", "/invoices?all=true", ACCOUNTS).expect(200)).body.items.find(
      (i: { id: string }) => i.id === invoiceId,
    ) as { number: string; dueNowMinor: number; outstandingMinor: number };
    expect(seen).toMatchObject({
      number: due.number,
      currency: "INR",
      outstandingMinor: due.outstandingMinor,
      dueNowMinor: due.dueNowMinor,
      // The firm had named no bank account when the invoice was issued.
      bank: null,
    });
    expect(seen.upi).toMatchObject({ address: "blacker@okbank", payeeName: "Blacker Interiors" });
    const asked = new URL(seen.upi.uri as string);
    expect(asked.protocol).toBe("upi:");
    expect(asked.searchParams.get("pa")).toBe("blacker@okbank");
    expect(asked.searchParams.get("cu")).toBe("INR");
    // Rupees with two decimals, worked out from what is due now and nothing else.
    expect(asked.searchParams.get("am")).toBe((due.dueNowMinor / 100).toFixed(2));
    expect(asked.searchParams.get("tn") ?? asked.searchParams.get("tr")).toContain(
      due.number.replace(/[^A-Za-z0-9./-]/g, "-"),
    );
    expect(seen.upi.qr).toMatch(/^data:image\/svg\+xml;base64,/);

    await portal(pay).expect(401);
    await portal(pay, raviSecret).expect(404);
    await portal(`/projects/${ravi.projectId}/invoices/${invoiceId}/pay`, raviSecret).expect(404);
    await portal(`/projects/${asha.projectId}/invoices/${draftInvoiceId}/pay`, ashaSecret).expect(404);
  });

  it("reaches nothing that is not their own: another client's project, quote or invoice is not found", async () => {
    await portal(`/projects/${asha.projectId}`).expect(401);
    await portal(`/projects/${asha.projectId}`, raviSecret).expect(404);
    await portal(`/projects/${asha.projectId}/quotes/${quoteId}/pdf`, raviSecret).expect(404);
    await portal(`/projects/${asha.projectId}/invoices/${invoiceId}/pdf`, raviSecret).expect(404);
    // Not by naming the other client's quote or invoice under a project of their own either.
    await portal(`/projects/${ravi.projectId}/quotes/${quoteId}/pdf`, raviSecret).expect(404);
    await portal(`/projects/${ravi.projectId}/invoices/${invoiceId}/pdf`, raviSecret).expect(404);
    // And what is still a draft inside the firm has no PDF for the client, even their own.
    await portal(`/projects/${asha.projectId}/quotes/${draftQuoteId}/pdf`, ashaSecret).expect(404);
    await portal(`/projects/${asha.projectId}/invoices/${draftInvoiceId}/pdf`, ashaSecret).expect(404);
    const empty = (await portal(`/projects/${ravi.projectId}`, raviSecret).expect(200)).body;
    expect(empty).toMatchObject({ quotes: [], invoices: [] });
  });

  it("is asked for nothing more once the invoice is paid", async () => {
    const before = (
      await portal(`/projects/${asha.projectId}/invoices/${invoiceId}/pay`, ashaSecret).expect(200)
    ).body as { outstandingMinor: number };
    await call("post", `/invoices/${invoiceId}/payments`, ACCOUNTS)
      .send({
        amount: (before.outstandingMinor / 100).toFixed(2),
        method: "bank_transfer",
        paidOn: today(),
        reference: `NEFT${RUN}`,
      })
      .expect(201);
    const after = (
      await portal(`/projects/${asha.projectId}/invoices/${invoiceId}/pay`, ashaSecret).expect(200)
    ).body;
    expect(after).toMatchObject({ outstandingMinor: 0, dueNowMinor: 0, upi: null, bank: null });
    const listed = (await portal(`/projects/${asha.projectId}`, ashaSecret).expect(200)).body.invoices[0];
    expect(listed).toMatchObject({ status: "paid", outstandingMinor: 0 });
  });
});
