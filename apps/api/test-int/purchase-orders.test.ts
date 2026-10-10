import { createMemoryStore } from "@designos/integrations-storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobQueue } from "../src/imports/job-queue.js";
import { JOB_QUEUE, STORAGE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const OWNER = "po-owner@blacker.example";
const BUYER = "po-buyer@blacker.example";
const PM = "po-pm@blacker.example";
const SALES = "po-sales@blacker.example";
const ESTIMATOR = "po-estimator@blacker.example";
const MANAGER = "po-manager@blacker.example";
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
let vendorId = "";
let storeId = "";
let projectId = "";
let plywood = "";
let hinge = "";
let first = "";
let big = "";

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
/** "Today" in India, where the workspace is. */
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const order = (over: Record<string, unknown> = {}) => ({
  vendorId,
  projectId,
  deliverToLocationId: storeId,
  expectedOn: today(),
  notes: "Deliver before noon",
  lines: [
    // Twelve sheets at 2,400.00 and two and a half boxes of hinges at 1,250.50.
    { catalogItemId: plywood, packs: "12", packSize: "32", packLabel: "8 x 4 sheet", priceMinor: 240000 },
    { catalogItemId: hinge, packs: "2.5", packSize: "50", packLabel: "Box of 50", priceMinor: 125050 },
  ],
  ...over,
});
const write = (body: unknown, email = BUYER) => call("post", "/purchase-orders", email).send(body as object);
const step = (id: string, what: string, email: string, body: object = {}) =>
  call("post", `/purchase-orders/${id}/${what}`, email).send(body);

beforeAll(async () => {
  h = await startApp({
    configure: (b) => b.overrideProvider(STORAGE).useValue(store).overrideProvider(JOB_QUEUE).useValue(queue),
  });
  await h.addUser(OWNER, "Olga Owner", "blacker", "owner_admin");
  await h.addUser(BUYER, "Banu Buyer", "blacker", "procurement");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(SALES, "Sam Sales", "blacker", "sales_executive");
  await h.addUser(ESTIMATOR, "Esther Estimator", "blacker", "estimator");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const item = async (name: string, category: string, unit: string): Promise<string> =>
    (
      await call("post", "/catalog/items", ESTIMATOR)
        .send({ name: `${name} ${RUN}`, category, pricing: "unit", unit })
        .expect(201)
    ).body.id as string;
  plywood = await item("Plywood 18 mm", "material", "sheet");
  hinge = await item("Soft-close hinge", "hardware", "no");
  vendorId = (
    await call("post", "/vendors", BUYER)
      .send({
        name: `Sharon Ply ${RUN}`,
        address: "12, Timber Street",
        city: "Chennai",
        taxNumber: "33AAACS1234A1Z5",
      })
      .expect(201)
  ).body.id as string;
  storeId = (
    await call("post", "/stock/locations", BUYER)
      .send({ name: `PO store ${RUN}` })
      .expect(201)
  ).body.id as string;
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `PO client ${RUN}` })
    .expect(201);
  projectId = (
    await call("post", "/projects", MANAGER)
      .send({ name: `PO 216/4 ${RUN}`, clientId: client.body.id })
      .expect(201)
  ).body.id as string;
  // A limit and a prefix of this workspace's own, for these tests.
  await call("put", "/purchasing-settings", OWNER)
    .send({ prefixes: { purchase_order: "BPO", goods_receipt: "GRN" }, approvalLimit: "40000" })
    .expect(200);
});

afterAll(async () => {
  // As it was, for whoever comes next.
  await call("put", "/purchasing-settings", OWNER)
    .send({ prefixes: { purchase_order: "PO", goods_receipt: "GRN" }, approvalLimit: null })
    .expect(200);
  await h.close();
});

describe("buying settings", () => {
  it("say how orders are numbered and up to what amount they go out without approval", async () => {
    const seen = await call("get", "/purchasing-settings", BUYER).expect(200);
    expect(seen.body).toEqual({
      // Requests for prices and production orders keep their usual prefixes when none is sent.
      settings: {
        prefixes: { purchase_order: "BPO", goods_receipt: "GRN", rfq: "RFQ", production_order: "PRD" },
        approvalLimit: "40000",
      },
      currency: "INR",
      approvalLimit: "40000",
    });
    await call("get", "/purchasing-settings", SALES).expect(403);
    await call("put", "/purchasing-settings", BUYER).send(seen.body.settings).expect(403);
    await call("put", "/purchasing-settings", OWNER)
      .send({ prefixes: { purchase_order: "TOO-LONG", goods_receipt: "GRN" }, approvalLimit: null })
      .expect(400);
    await call("put", "/purchasing-settings", OWNER)
      .send({ prefixes: { purchase_order: "PO", goods_receipt: "GRN" }, approvalLimit: "a lot" })
      .expect(400);
    // Without a limit of its own, the UAE workspace has its country's: 2,500 dirhams.
    const uae = await call("get", "/purchasing-settings", UAE_ADMIN, "test-interiors").expect(200);
    expect(uae.body).toMatchObject({ currency: "AED", approvalLimit: "2500" });
  });
});

describe("purchase orders", () => {
  it("are written in draft by whoever buys, with every amount worked out", async () => {
    await write(order(), SALES).expect(403);
    await write(order(), PM).expect(403);
    await write(order({ lines: [] })).expect(400);
    await write(order({ lines: [{ catalogItemId: plywood, packs: "0", priceMinor: 100 }] })).expect(400);
    await write(order({ lines: [{ catalogItemId: plywood, packs: "1", priceMinor: -1 }] })).expect(400);
    await write(
      order({ lines: [{ catalogItemId: plywood, packs: "1", priceMinor: 1, taxRate: "101" }] }),
    ).expect(400);
    await write(order({ deliverToSiteOfProjectId: projectId })).expect(400); // two places
    expect((await write(order({ vendorId: plywood })).expect(400)).body.error.code).toBe("no_such_vendor");
    expect((await write(order({ projectId: plywood })).expect(400)).body.error.code).toBe("no_such_project");
    expect((await write(order({ deliverToLocationId: plywood })).expect(400)).body.error.code).toBe(
      "no_such_place",
    );
    expect(
      (await write(order({ lines: [{ catalogItemId: vendorId, packs: "1", priceMinor: 1 }] })).expect(400))
        .body.error.code,
    ).toBe("no_such_item");

    const made = await write(order()).expect(201);
    first = made.body.id as string;
    expect(made.body).toMatchObject({
      number: null,
      status: "draft",
      vendor: { id: vendorId, name: `Sharon Ply ${RUN}` },
      project: { id: projectId, name: `PO 216/4 ${RUN}` },
      deliverTo: { id: storeId, name: `PO store ${RUN}` },
      currency: "INR",
      taxTreatment: "same_state",
      notes: "Deliver before noon",
      expectedOn: today(),
      orderDate: null,
      // 28,800.00 and 3,126.25; 18% on 31,926.25 is 5,746.73, halved as on a quote.
      totalMinor: 3767298,
      amounts: {
        taxableMinor: 3192625,
        taxMinor: 574673,
        groups: [
          {
            rate: "18",
            components: [
              { name: "CGST", rate: "9", amountMinor: 287337 },
              { name: "SGST", rate: "9", amountMinor: 287336 },
            ],
          },
        ],
      },
      approvalLimitMinor: 4000000,
      needsApproval: false,
      actions: ["edit", "delete", "order", "cancel"],
    });
    expect(made.body.lines).toMatchObject([
      {
        catalogItemId: plywood,
        description: `Plywood 18 mm ${RUN}`,
        unit: "sheet",
        packSize: "32",
        packLabel: "8 x 4 sheet",
        packs: "12",
        priceMinor: 240000,
        taxRate: null,
        amountMinor: 2880000,
      },
      { catalogItemId: hinge, unit: "no", packs: "2.5", priceMinor: 125050, amountMinor: 312625 },
    ]);
    expect(made.body.history).toMatchObject({ createdBy: "Banu Buyer", orderedAt: null });
    // Someone who approves but does not buy may place or cancel it, not rewrite it.
    expect((await call("get", `/purchase-orders/${first}`, PM).expect(200)).body.actions).toEqual([
      "order",
      "cancel",
    ]);
    await call("get", `/purchase-orders/${first}`, SALES).expect(403);
    await call("get", `/purchase-orders/${first}`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("are rewritten as a whole while in draft: another state's vendor carries integrated tax", async () => {
    await call("put", `/purchase-orders/${first}`, PM).send(order()).expect(403);
    const changed = await call("put", `/purchase-orders/${first}`, BUYER)
      .send(
        order({
          taxTreatment: "other_state",
          deliverToLocationId: null,
          deliverToSiteOfProjectId: projectId,
          lines: [
            { catalogItemId: plywood, packs: "10", priceMinor: 240000 },
            { catalogItemId: hinge, packs: "4", priceMinor: 100000, taxRate: "12" },
          ],
        }),
      )
      .expect(200);
    expect(changed.body).toMatchObject({
      taxTreatment: "other_state",
      deliverTo: { name: `PO 216/4 ${RUN}` }, // the project's site, made on the way
      // 24,000.00 at 18% and 4,000.00 at 12%.
      totalMinor: 3280000,
      amounts: { taxableMinor: 2800000, taxMinor: 480000 },
    });
    expect(changed.body.lines).toHaveLength(2);
    expect(changed.body.lines[0]).toMatchObject({ packSize: "1", packLabel: null });
    expect(
      (changed.body.amounts.groups as { components: { name: string }[] }[]).flatMap((g) =>
        g.components.map((c) => c.name),
      ),
    ).toEqual(["IGST", "IGST"]);
    const none = await call("put", `/purchase-orders/${first}`, BUYER)
      .send(order({ taxTreatment: "none" }))
      .expect(200);
    expect(none.body).toMatchObject({ totalMinor: 3192625, amounts: { taxMinor: 0 } });
    await call("put", `/purchase-orders/${first}`, BUYER).send(order()).expect(200);
  });

  it("within the limit are placed by whoever buys, and then have a number and do not change", async () => {
    const placed = await step(first, "order", BUYER).expect(200);
    // Placed, it waits for its goods: whoever keeps the stock receives them, or gives up what does not come.
    expect(placed.body).toMatchObject({
      status: "ordered",
      orderDate: today(),
      actions: ["receive", "close"],
    });
    expect(placed.body.number).toMatch(/^BPO\/\d\d-\d\d\/\d{4}$/);
    expect(placed.body.history).toMatchObject({ orderedBy: "Banu Buyer", approvedBy: null });
    for (const refused of [
      await call("put", `/purchase-orders/${first}`, BUYER).send(order()).expect(409),
      await call("delete", `/purchase-orders/${first}`, BUYER).expect(409),
      await step(first, "order", BUYER).expect(409),
      await step(first, "request", BUYER).expect(409),
      await step(first, "return", PM, { note: "Too late" }).expect(409),
    ])
      expect(refused.body.error.code).toBe("purchase_order_wrong_state");
    // What the order says about buyer and vendor is kept as it was on that day.
    const kept = (await h.pool.query("SELECT details FROM app.purchase_orders WHERE id=$1", [first]))
      .rows[0] as {
      details: { vendor: { name: string; address: string; taxNumber: string }; deliverTo: string };
    };
    expect(kept.details.vendor).toEqual({
      name: `Sharon Ply ${RUN}`,
      address: "12, Timber Street, Chennai",
      taxNumber: "33AAACS1234A1Z5",
    });
    expect(kept.details.deliverTo).toBe(`PO store ${RUN}`);
  });

  it("above the limit wait for someone who approves, who places them or sends them back", async () => {
    // Twenty sheets: 48,000.00 and 8,640.00 of tax, above the limit of 40,000.00.
    const made = await write(
      order({ lines: [{ catalogItemId: plywood, packs: "20", priceMinor: 240000 }] }),
    ).expect(201);
    big = made.body.id as string;
    expect(made.body).toMatchObject({
      totalMinor: 5664000,
      needsApproval: true,
      actions: ["edit", "delete", "request", "cancel"],
    });
    expect((await step(big, "order", BUYER).expect(409)).body.error.code).toBe("needs_approval");
    await step(big, "request", PM).expect(403);
    const waiting = await step(big, "request", BUYER).expect(200);
    expect(waiting.body).toMatchObject({ status: "awaiting_approval", actions: ["cancel"] });
    expect(waiting.body.history).toMatchObject({ requestedBy: "Banu Buyer" });
    expect(
      (await call("put", `/purchase-orders/${big}`, BUYER).send(order()).expect(409)).body.error.code,
    ).toBe("purchase_order_wrong_state");
    await step(big, "return", BUYER, { note: "Mine" }).expect(403);
    await step(big, "return", PM, {}).expect(400);
    const back = await step(big, "return", PM, { note: "Ask Sharon for a better price" }).expect(200);
    expect(back.body).toMatchObject({ status: "draft" });
    expect(back.body.history.returnedNote).toBe("Ask Sharon for a better price");
    await step(big, "request", BUYER).expect(200);
    expect((await call("get", `/purchase-orders/${big}`, PM).expect(200)).body.actions).toEqual([
      "approve",
      "return",
      "cancel",
    ]);
    const approved = await step(big, "order", PM).expect(200);
    expect(approved.body).toMatchObject({ status: "ordered", actions: ["cancel", "receive", "close"] });
    expect(approved.body.history).toMatchObject({ approvedBy: "Prem Manager", orderedBy: "Prem Manager" });
    // The next number of the same year.
    const [a, b] = [
      (await call("get", `/purchase-orders/${first}`, BUYER).expect(200)).body.number as string,
      approved.body.number as string,
    ];
    expect(Number(b.slice(-4))).toBe(Number(a.slice(-4)) + 1);
    // The owner places an order above the limit in one step.
    const direct = await write(
      order({ lines: [{ catalogItemId: plywood, packs: "30", priceMinor: 240000 }] }),
    ).expect(201);
    const done = await step(direct.body.id as string, "order", OWNER).expect(200);
    expect(done.body.history).toMatchObject({ approvedBy: "Olga Owner" });
  });

  it("are cancelled with a reason: a draft by whoever buys, one that went out by someone who approves", async () => {
    const draft = await write(order()).expect(201);
    await step(draft.body.id as string, "cancel", SALES, { reason: "No" }).expect(403);
    await step(draft.body.id as string, "cancel", BUYER, {}).expect(400);
    const gone = await step(draft.body.id as string, "cancel", BUYER, {
      reason: "Ordered by phone instead",
    }).expect(200);
    expect(gone.body).toMatchObject({ status: "cancelled", number: null, actions: [] });
    expect(gone.body.history).toMatchObject({
      cancelledBy: "Banu Buyer",
      cancelReason: "Ordered by phone instead",
    });
    expect(
      (await step(draft.body.id as string, "cancel", BUYER, { reason: "Twice" }).expect(409)).body.error.code,
    ).toBe("purchase_order_wrong_state");
    expect(
      (await step(first, "cancel", BUYER, { reason: "Changed my mind" }).expect(409)).body.error.code,
    ).toBe("not_allowed");
    const cancelled = await step(first, "cancel", PM, { reason: "The vendor cannot deliver" }).expect(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(cancelled.body.number).toMatch(/^BPO\//); // its number stays used
    // A draft that was never placed can simply be removed.
    const spare = await write(order()).expect(201);
    await call("delete", `/purchase-orders/${spare.body.id as string}`, PM).expect(403);
    await call("delete", `/purchase-orders/${spare.body.id as string}`, BUYER).expect(200);
    await call("get", `/purchase-orders/${spare.body.id as string}`, BUYER).expect(404);
  });

  it("keep their vendor and their items on record", async () => {
    expect((await call("delete", `/vendors/${vendorId}`, BUYER).expect(409)).body.error.code).toBe(
      "vendor_in_use",
    );
    expect((await call("delete", `/catalog/items/${plywood}`, ESTIMATOR).expect(409)).body.error.code).toBe(
      "item_in_use",
    );
    // A vendor that is switched off gets no new orders.
    await call("patch", `/vendors/${vendorId}`, BUYER).send({ active: false }).expect(200);
    expect((await write(order()).expect(409)).body.error.code).toBe("vendor_off");
    await call("patch", `/vendors/${vendorId}`, BUYER).send({ active: true }).expect(200);
  });

  it("are listed newest first, and found by state, vendor, project and number", async () => {
    const mine = async (query: string): Promise<{ id: string; status: string; number: string | null }[]> =>
      (await call("get", `/purchase-orders?${query}`, PM).expect(200)).body.items as {
        id: string;
        status: string;
        number: string | null;
      }[];
    const all = await mine(`vendorId=${vendorId}`);
    expect(all.map((o) => o.status).sort()).toEqual(["cancelled", "cancelled", "ordered", "ordered"]);
    expect((await mine(`vendorId=${vendorId}&status=ordered`)).map((o) => o.id)).toContain(big);
    expect((await mine(`projectId=${projectId}&status=cancelled`)).map((o) => o.id)).toContain(first);
    const number = all.find((o) => o.id === big)?.number ?? "";
    expect((await mine(`q=${encodeURIComponent(number)}`)).map((o) => o.id)).toEqual([big]);
    expect((await mine(`q=${encodeURIComponent(`sharon ${RUN}`)}`)).length).toBe(4);
    await call("get", "/purchase-orders?status=lost", PM).expect(400);
    await call("get", "/purchase-orders", SALES).expect(403);
    const theirs = await call("get", "/purchase-orders", UAE_ADMIN, "test-interiors").expect(200);
    expect(theirs.body.items.map((o: { id: string }) => o.id)).not.toContain(big);
    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='purchase_order' AND entity_id=$1 ORDER BY created_at",
      [big],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      "POST /purchase-orders",
      "POST /purchase-orders/:id/request",
      "POST /purchase-orders/:id/return",
      "POST /purchase-orders/:id/request",
      "POST /purchase-orders/:id/order",
    ]);
  });

  it("are printed for the vendor: a draft without a number, a placed one as it was placed", async () => {
    const draft = await write(order()).expect(201);
    const draftId = draft.body.id as string;
    await call("post", `/purchase-orders/${draftId}/pdf`, SALES).send({}).expect(403);
    await call("post", `/purchase-orders/${draftId}/pdf`, UAE_ADMIN, "test-interiors").send({}).expect(404);
    await call("post", `/purchase-orders/${draftId}/pdf`, BUYER).send({ locale: "xx" }).expect(400);
    const before = queued.length;
    const asked = await call("post", `/purchase-orders/${draftId}/pdf`, BUYER).send({}).expect(202);
    expect(asked.body).toMatchObject({ status: "pending", locale: "en", fileName: "purchase-order-en.pdf" });
    expect(queued.slice(before)).toEqual([
      { name: "document-pdf", data: { tenantId: expect.any(String), documentId: asked.body.id } },
    ]);
    const kept = (await h.pool.query("SELECT kind, input FROM app.documents WHERE id=$1", [asked.body.id]))
      .rows[0] as {
      kind: string;
      input: { document: Record<string, unknown> };
    };
    expect(kept.kind).toBe("purchase_order");
    expect(kept.input.document).toMatchObject({
      number: null,
      date: today(),
      expectedOn: today(),
      deliverTo: `PO store ${RUN}`,
      projectName: `PO 216/4 ${RUN}`,
      currency: "INR",
      vendor: {
        name: `Sharon Ply ${RUN}`,
        lines: ["12, Timber Street, Chennai"],
        taxNumber: "33AAACS1234A1Z5",
      },
      lines: [
        {
          description: `Plywood 18 mm ${RUN}`,
          packLabel: "8 x 4 sheet",
          packSize: "32",
          unit: "sheet",
          packs: "12",
        },
        { description: `Soft-close hinge ${RUN}`, packs: "2.5", priceMinor: 125050, amountMinor: 312625 },
      ],
      amounts: { taxableMinor: 3192625, totalMinor: 3767298 },
      amountInWords: "Thirty-seven thousand six hundred and seventy-two rupees and ninety-eight paise only",
      notes: "Deliver before noon",
    });
    expect(
      (await call("get", `/purchase-orders/${draftId}/pdf/${asked.body.id as string}`, PM).expect(200)).body
        .status,
    ).toBe("pending");
    expect(
      (await call("get", `/purchase-orders/${draftId}/pdf/${asked.body.id as string}/file`, PM).expect(409))
        .body.error.code,
    ).toBe("not_ready");
    // Placed, it is another document: it has its number, in the file's name too.
    const placed = await step(draftId, "order", BUYER).expect(200);
    const final = await call("post", `/purchase-orders/${draftId}/pdf`, BUYER)
      .send({ locale: "ta" })
      .expect(202);
    expect(final.body.id).not.toBe(asked.body.id);
    expect(final.body.fileName).toBe(`${(placed.body.number as string).replace(/\//g, "-")}-ta.pdf`);
    const said = (await h.pool.query("SELECT input FROM app.documents WHERE id=$1", [final.body.id]))
      .rows[0] as {
      input: { document: { number: string; date: string } };
    };
    expect(said.input.document).toMatchObject({ number: placed.body.number, date: today() });
    // A cancelled order is not printed.
    await step(draftId, "cancel", PM, { reason: "Printed for the test" }).expect(200);
    expect(
      (await call("post", `/purchase-orders/${draftId}/pdf`, BUYER).send({}).expect(409)).body.error.code,
    ).toBe("purchase_order_cancelled");
  });

  it("work the same in the UAE workspace, in dirhams with VAT and its own limit", async () => {
    const uae = (method: "get" | "post", path: string) => call(method, path, UAE_ADMIN, "test-interiors");
    const item = (
      await uae("post", "/catalog/items")
        .send({ name: `Marble ${RUN}`, category: "material", pricing: "unit", unit: "sheet" })
        .expect(201)
    ).body.id as string;
    const vendor = (
      await uae("post", "/vendors")
        .send({ name: `Gulf Stone ${RUN}` })
        .expect(201)
    ).body.id as string;
    const made = await uae("post", "/purchase-orders")
      .send({ vendorId: vendor, lines: [{ catalogItemId: item, packs: "3", priceMinor: 19999 }] })
      .expect(201);
    expect(made.body).toMatchObject({
      currency: "AED",
      project: null,
      deliverTo: null,
      // 599.97 and 30.00 of VAT, below the limit of 2,500.00.
      totalMinor: 62997,
      approvalLimitMinor: 250000,
      needsApproval: false,
      amounts: { groups: [{ rate: "5", components: [{ name: "VAT", amountMinor: 3000 }] }] },
    });
    const placed = await uae("post", `/purchase-orders/${made.body.id as string}/order`)
      .send({})
      .expect(200);
    expect(placed.body.number).toMatch(/^PO\/\d{4}\/\d{4}$/); // numbered by the calendar year
  });
});
