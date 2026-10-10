import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const PM = "prd-pm@blacker.example";
const MANAGER = "prd-manager@blacker.example";
const ACCOUNTS = "prd-accounts@blacker.example";
const SITE = "prd-site@blacker.example";
const EXEC = "prd-exec@blacker.example";
const ESTIMATOR = "prd-estimator@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const CLIENT = `Production client ${RUN}`;
let projectId = "";
let otherProjectId = "";
let contractId = "";
let unsignedId = "";
let plywood = "";
let storeId = "";
let orderId = "";
let number = "";

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const order = (over: Record<string, unknown> = {}) => ({
  projectId,
  title: "Bedroom wardrobes",
  dueOn: "2026-11-20",
  notes: "Laminate 1 mm, matt",
  contractId,
  paymentLine: 1,
  items: [
    { description: "Wardrobe, 3 doors", quantity: "2", unit: "no" },
    { description: "Loft shutters", quantity: "36.5", unit: "sqft" },
  ],
  ...over,
});
const write = (body: unknown, email = PM) => call("post", "/production-orders", email).send(body as object);
const step = (id: string, what: string, email = PM, body: object = {}) =>
  call("post", `/production-orders/${id}/${what}`, email).send(body);
const SIDE = {
  part: "Side panel",
  lengthMm: "2100",
  widthMm: "560",
  thicknessMm: "18",
  quantity: 2,
  material: "Plywood BWP",
  bandLong: 2,
  bandShort: 0,
};
const SHELF = { ...SIDE, part: "Shelf", lengthMm: "864", widthMm: "540", quantity: 5, bandLong: 1 };

/** A project's contract with "On dispatch" as the second line of its schedule; signed unless told otherwise. */
async function contractFor(project: string, sign: boolean): Promise<string> {
  const quote = await call("post", `/projects/${project}/quotes`, MANAGER).send({}).expect(201);
  const quoteId = quote.body.id as string;
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({
      title: "Bedroom works",
      issueDate: today(),
      validUntil: "2027-03-31",
      rounding: "none",
      schedule: [
        { label: "Advance", percent: "50" },
        { label: "On dispatch", percent: "40" },
        { label: "On handover", percent: "10" },
      ],
      sections: [
        { title: "Bedroom", lines: [{ description: "Wardrobe", kind: "lump_sum", amount: "100000" }] },
      ],
    })
    .expect(200);
  await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
  const contract = await call("post", `/quotes/${quoteId}/contract`, MANAGER).send({}).expect(201);
  if (sign)
    await call("post", `/contracts/${contract.body.id as string}/sign`, MANAGER)
      .send({ signedByName: "Sangeetha R" })
      .expect(200);
  return contract.body.id as string;
}

beforeAll(async () => {
  h = await startApp();
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ACCOUNTS, "Anil Accounts", "blacker", "accounts");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
  await h.addUser(ESTIMATOR, "Esther Estimator", "blacker", "estimator");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: CLIENT })
    .expect(201);
  const project = async (name: string): Promise<string> =>
    (
      await call("post", "/projects", MANAGER)
        .send({ name: `${name} ${RUN}`, clientId: client.body.id })
        .expect(201)
    ).body.id as string;
  projectId = await project("Production 216/4");
  otherProjectId = await project("Production other");
  contractId = await contractFor(projectId, true);
  unsignedId = await contractFor(otherProjectId, false);
  plywood = (
    await call("post", "/catalog/items", ESTIMATOR)
      .send({ name: `Production plywood ${RUN}`, category: "material", pricing: "unit", unit: "sheet" })
      .expect(201)
  ).body.id as string;
  storeId = (
    await call("post", "/stock/locations", PM)
      .send({ name: `Factory store ${RUN}` })
      .expect(201)
  ).body.id as string;
  await call("post", "/stock/movements", PM)
    .send({ kind: "opening", locationId: storeId, catalogItemId: plywood, quantity: "20" })
    .expect(201);
});

afterAll(async () => {
  await h.close();
});

describe("production orders", () => {
  it("are written for a project by those who run production, and get a number", async () => {
    await write(order(), EXEC).expect(403);
    // Accounts follow production; they do not write it.
    await write(order(), ACCOUNTS).expect(403);
    const made = await write(order()).expect(201);
    orderId = made.body.id as string;
    number = made.body.number as string;
    expect(number).toMatch(/^PRD\/\d{2}-\d{2}\/\d{4}$/);
    expect(made.body).toMatchObject({
      title: "Bedroom wardrobes",
      stage: "planned",
      project: { id: projectId },
      client: CLIENT,
      dueOn: "2026-11-20",
      notes: "Laminate 1 mm, matt",
      payment: { contractId, line: 1, label: "On dispatch" },
      next: "cutting",
      previous: null,
      history: [],
      materials: [],
      cutList: { parts: [], totals: { boards: [], pieces: 0, areaSqM: "0.000", bandM: "0.000" } },
      actions: ["edit", "delete", "advance", "cancel", "cut_list", "issue"],
    });
    expect(made.body.items).toMatchObject([
      { description: "Wardrobe, 3 doors", quantity: "2", unit: "no" },
      { description: "Loft shutters", quantity: "36.5", unit: "sqft" },
    ]);
    const next = await write(order({ contractId: null, paymentLine: null, title: "Kitchen" })).expect(201);
    const sequence = (n: string): number => Number(n.split("/")[2]);
    expect(sequence(next.body.number as string)).toBe(sequence(number) + 1);
    expect(next.body.payment).toBeNull();
    // One that was never started is removed without a trace on the floor.
    await call("delete", `/production-orders/${next.body.id as string}`, ACCOUNTS).expect(403);
    await call("delete", `/production-orders/${next.body.id as string}`, PM).expect(200);
    await call("get", `/production-orders/${next.body.id as string}`, PM).expect(404);
  });

  it("refuse what does not add up", async () => {
    const bad = async (over: Record<string, unknown>, code?: string, status = 400): Promise<void> => {
      const res = await write(order(over)).expect(status);
      if (code) expect(res.body.error.code).toBe(code);
    };
    await bad({ items: [] });
    await bad({ title: " " });
    await bad({ items: [{ description: "Wardrobe", quantity: "0", unit: "no" }] });
    await bad({ items: [{ description: "Wardrobe", quantity: "1", unit: "bucket" }] });
    await bad({ dueOn: "soon" });
    await bad({ paymentLine: null });
    await bad({ contractId: null });
    await bad({ projectId: "018f4e6a-0000-7000-8000-000000000001" }, "no_such_project");
    // A contract of another project, a line the schedule does not have, and a contract nobody has signed.
    await bad({ contractId: unsignedId }, "no_such_contract");
    await bad({ paymentLine: 3 }, "no_such_payment_line");
    await bad({ projectId: otherProjectId, contractId: unsignedId }, "contract_not_signed", 409);
  });

  it("offer the project's signed contracts and their payment lines to choose from", async () => {
    await call("get", `/production-orders/options?projectId=${projectId}`, ACCOUNTS).expect(403);
    await call("get", "/production-orders/options", PM).expect(400);
    const seen = await call("get", `/production-orders/options?projectId=${projectId}`, PM).expect(200);
    expect(seen.body.contracts).toMatchObject([
      {
        id: contractId,
        lines: [
          { index: 0, label: "Advance", percent: "50" },
          { index: 1, label: "On dispatch", percent: "40" },
          { index: 2, label: "On handover", percent: "10" },
        ],
      },
    ]);
    const none = await call("get", `/production-orders/options?projectId=${otherProjectId}`, PM).expect(200);
    expect(none.body.contracts).toEqual([]);
  });

  it("are read by those who follow production, for the projects they see", async () => {
    await call("get", "/production-orders", EXEC).expect(403);
    await call("get", `/production-orders/${orderId}`, EXEC).expect(403);
    await call("get", `/production-orders/${orderId}`, UAE_ADMIN, "test-interiors").expect(404);
    const theirs = await call("get", "/production-orders", UAE_ADMIN, "test-interiors").expect(200);
    expect((theirs.body.items as { id: string }[]).some((one) => one.id === orderId)).toBe(false);
    // The site supervisor is not on this project yet.
    await call("get", `/production-orders/${orderId}`, SITE).expect(404);
    expect(
      ((await call("get", "/production-orders", SITE).expect(200)).body.items as { id: string }[]).some(
        (one) => one.id === orderId,
      ),
    ).toBe(false);
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(SITE) })
      .expect(200);
    const seen = await call("get", `/production-orders/${orderId}`, SITE).expect(200);
    // Reading only: nothing to do with it.
    expect(seen.body.actions).toEqual([]);
    const listed = await call("get", `/production-orders?projectId=${projectId}&show=open`, ACCOUNTS).expect(
      200,
    );
    expect(listed.body.items).toMatchObject([{ id: orderId, number, stage: "planned", client: CLIENT }]);
    expect(
      (await call("get", "/production-orders?stage=assembly", PM).expect(200)).body.items,
    ).not.toContainEqual(expect.objectContaining({ id: orderId }));
    await call("get", "/production-orders?stage=painting", PM).expect(400);
  });

  it("are rewritten as a whole while they have not gone out, and stay with their project", async () => {
    await call("put", `/production-orders/${orderId}`, ACCOUNTS).send(order()).expect(403);
    const changed = await call("put", `/production-orders/${orderId}`, PM)
      .send(order({ title: "Bedroom wardrobes and loft", items: [order().items[0]] }))
      .expect(200);
    expect(changed.body).toMatchObject({ title: "Bedroom wardrobes and loft", number });
    expect(changed.body.items).toHaveLength(1);
    const moved = await call("put", `/production-orders/${orderId}`, PM)
      .send(order({ projectId: otherProjectId, contractId: null, paymentLine: null }))
      .expect(400);
    expect(moved.body.error.code).toBe("project_fixed");
  });

  it("keep a cut list: typed, or read from a CSV file, and given out as one", async () => {
    await call("put", `/production-orders/${orderId}/cut-list`, ACCOUNTS)
      .send({ parts: [SIDE] })
      .expect(403);
    const typed = await call("put", `/production-orders/${orderId}/cut-list`, PM)
      .send({ parts: [SIDE, SHELF] })
      .expect(200);
    expect(typed.body.cutList.parts).toMatchObject([SIDE, SHELF]);
    // 2 x 2.1 x 0.56 + 5 x 0.864 x 0.54 square metres; 2 x 2 x 2.1 + 5 x 0.864 metres of edge band.
    expect(typed.body.cutList.totals).toEqual({
      boards: [{ material: "Plywood BWP", thicknessMm: "18", pieces: 7, areaSqM: "4.685", bandM: "12.720" }],
      pieces: 7,
      areaSqM: "4.685",
      bandM: "12.720",
    });
    await call("put", `/production-orders/${orderId}/cut-list`, PM)
      .send({ parts: [{ ...SIDE, lengthMm: "0" }] })
      .expect(400);
    await call("put", `/production-orders/${orderId}/cut-list`, PM)
      .send({ parts: [{ ...SIDE, bandLong: 3 }] })
      .expect(400);

    const file = await call("get", `/production-orders/${orderId}/cut-list.csv`, ACCOUNTS).expect(200);
    expect(file.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(file.headers["content-disposition"]).toBe(
      `attachment; filename="cut-list-${number.replaceAll("/", "-")}.csv"`,
    );
    const rows = file.text.slice(1).split("\r\n");
    expect(rows[0]).toBe(
      "Part,Length (mm),Width (mm),Thickness (mm),Quantity,Material,Long edges banded,Short edges banded",
    );
    expect(rows[1]).toBe("Side panel,2100,560,18,2,Plywood BWP,2,0");
    await call("get", `/production-orders/${orderId}/cut-list.csv`, EXEC).expect(403);

    // The file comes back in with a back panel added; a row that is wrong keeps what was there.
    const wrong = await call("post", `/production-orders/${orderId}/cut-list/import`, PM)
      .send({ csv: `${file.text}Back,2100,wide,6,1,Plywood BWP\r\n` })
      .expect(400);
    expect(wrong.body.error).toMatchObject({
      code: "cut_list_invalid",
      details: { problem: "width", line: 4 },
    });
    expect(
      (await call("get", `/production-orders/${orderId}`, PM).expect(200)).body.cutList.parts,
    ).toHaveLength(2);
    const read = await call("post", `/production-orders/${orderId}/cut-list/import`, PM)
      .send({ csv: `${file.text}Back,2100,900,6,1,Plywood BWP\r\n` })
      .expect(200);
    expect(read.body.cutList.parts).toHaveLength(3);
    expect(read.body.cutList.totals.boards).toMatchObject([
      { thicknessMm: "18", pieces: 7 },
      { thicknessMm: "6", pieces: 1, areaSqM: "1.890", bandM: "0.000" },
    ]);
    await call("post", `/production-orders/${orderId}/cut-list/import`, ACCOUNTS)
      .send({ csv: file.text })
      .expect(403);
  });

  it("take materials from stock: an issue names the order and goes to its project", async () => {
    const issue = (body: Record<string, unknown>, email = PM) =>
      call("post", "/stock/movements", email).send({
        kind: "issue",
        locationId: storeId,
        catalogItemId: plywood,
        productionOrderId: orderId,
        ...body,
      });
    await issue({ quantity: "5" }).expect(201);
    await issue({ kind: "return", quantity: "2" }).expect(201);
    const seen = await call("get", `/production-orders/${orderId}`, PM).expect(200);
    expect(seen.body.materials).toEqual([
      { catalogItemId: plywood, name: `Production plywood ${RUN}`, unit: "sheet", quantity: "3" },
    ]);
    const kept = await h.pool.query(
      "SELECT project_id, ref_type, quantity::text AS quantity FROM app.stock_movements WHERE ref_id = $1 ORDER BY created_at, quantity",
      [orderId],
    );
    expect(kept.rows).toEqual([
      { project_id: projectId, ref_type: "production_order", quantity: "-5.000" },
      { project_id: projectId, ref_type: "production_order", quantity: "2.000" },
    ]);
    expect((await issue({ quantity: "1", projectId: otherProjectId }).expect(400)).body.error.code).toBe(
      "no_such_production_order",
    );
    expect(
      (await issue({ quantity: "1", productionOrderId: "018f4e6a-0000-7000-8000-000000000001" }).expect(400))
        .body.error.code,
    ).toBe("no_such_production_order");
    await issue({ kind: "opening", quantity: "1" }).expect(400);
    // What has had materials is not removed any more.
    expect((await call("delete", `/production-orders/${orderId}`, PM).expect(409)).body.error.code).toBe(
      "production_in_use",
    );
  });

  it("move through the stages one at a time, back one with a reason, and tell those who bill on dispatch", async () => {
    await step(orderId, "advance", ACCOUNTS).expect(403);
    for (const stage of ["cutting", "edge_banding", "assembly", "quality_check"])
      expect((await step(orderId, "advance").expect(200)).body.stage).toBe(stage);
    const checked = await call("get", `/production-orders/${orderId}`, PM).expect(200);
    expect(checked.body).toMatchObject({
      next: "dispatch",
      previous: "assembly",
      actions: ["edit", "advance", "back", "cancel", "cut_list", "issue"],
    });
    // The quality check fails: back to assembly, and that needs a reason.
    await step(orderId, "back").expect(400);
    const back = await step(orderId, "back", PM, { reason: "A door is scratched" }).expect(200);
    expect(back.body.stage).toBe("assembly");
    expect((await step(orderId, "advance").expect(200)).body.stage).toBe("quality_check");
    expect((await step(orderId, "advance").expect(200)).body.stage).toBe("dispatch");
    const gone = await step(orderId, "advance").expect(200);
    expect(gone.body).toMatchObject({ stage: "dispatched", next: null, previous: null, actions: [] });
    expect(gone.body.dispatchedAt).not.toBeNull();
    expect(
      (gone.body.history as { from: string; to: string; note: string | null; by: string }[]).map((e) => [
        e.from,
        e.to,
        e.note,
        e.by,
      ]),
    ).toEqual([
      ["planned", "cutting", null, "Prem Manager"],
      ["cutting", "edge_banding", null, "Prem Manager"],
      ["edge_banding", "assembly", null, "Prem Manager"],
      ["assembly", "quality_check", null, "Prem Manager"],
      ["quality_check", "assembly", "A door is scratched", "Prem Manager"],
      ["assembly", "quality_check", null, "Prem Manager"],
      ["quality_check", "dispatch", null, "Prem Manager"],
      ["dispatch", "dispatched", null, "Prem Manager"],
    ]);

    // Those who bill are told which payment is now to be invoiced, and are led to the contract.
    const inbox = await call("get", "/notifications?show=unread", ACCOUNTS).expect(200);
    const told = (inbox.body.items as Record<string, unknown>[]).find(
      (n) => n.kind === "dispatch_payment_due" && n.productionOrderId === orderId,
    );
    expect(told).toMatchObject({
      subject: `${number}: ${CLIENT}`,
      note: "On dispatch",
      contractId,
      projectId,
    });
    const who = await h.pool.query(
      "SELECT user_id FROM app.notifications WHERE kind = 'dispatch_payment_due' AND detail->>'productionOrderId' = $1",
      [orderId],
    );
    const users = who.rows.map((r: { user_id: string }) => r.user_id);
    expect(users).toContain(h.userId(ACCOUNTS));
    expect(users).toContain(h.userId(MANAGER));
    // Whoever does not bill is not told.
    expect(users).not.toContain(h.userId(PM));
    expect(users).not.toContain(h.userId(SITE));

    // It has gone out: nothing more is done to it.
    const refusals: [number, string][] = [];
    for (const refused of [
      () => step(orderId, "advance"),
      () => step(orderId, "back", PM, { reason: "Late" }),
      () => step(orderId, "cancel", PM, { reason: "Late" }),
      () => call("put", `/production-orders/${orderId}`, PM).send(order()),
      () => call("put", `/production-orders/${orderId}/cut-list`, PM).send({ parts: [] }),
      () => call("delete", `/production-orders/${orderId}`, PM),
    ]) {
      const res = await refused();
      refusals.push([res.status, (res.body as { error?: { code?: string } }).error?.code ?? ""]);
    }
    expect(refusals).toEqual([
      [409, "production_wrong_state"],
      [409, "production_wrong_state"],
      [409, "production_wrong_state"],
      [409, "production_wrong_state"],
      [409, "production_wrong_state"],
      [409, "production_in_use"],
    ]);
    const late = await call("post", "/stock/movements", PM)
      .send({
        kind: "issue",
        locationId: storeId,
        catalogItemId: plywood,
        quantity: "1",
        productionOrderId: orderId,
      })
      .expect(409);
    expect(late.body.error.code).toBe("production_closed");
    const audit = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type = 'production_order' AND entity_id = $1",
      [orderId],
    );
    // Written, rewritten, cut list three times, and eight moves.
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(12);
  });

  it("tell nobody when no payment line is named, and can be given up with a reason", async () => {
    const plain = await write(order({ contractId: null, paymentLine: null, title: "Shoe rack" })).expect(201);
    const id = plain.body.id as string;
    for (let i = 0; i < 6; i += 1) await step(id, "advance").expect(200);
    const told = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.notifications WHERE detail->>'productionOrderId' = $1",
      [id],
    );
    expect(told.rows[0].n).toBe(0);

    const dropped = await write(order({ title: "TV unit" })).expect(201);
    await step(dropped.body.id as string, "advance").expect(200);
    // Started, so it is not removed; it is cancelled, and that needs a reason.
    expect(
      (await call("delete", `/production-orders/${dropped.body.id as string}`, PM).expect(409)).body.error
        .code,
    ).toBe("production_wrong_state");
    await step(dropped.body.id as string, "cancel").expect(400);
    const cancelled = await step(dropped.body.id as string, "cancel", PM, {
      reason: "The client dropped the TV unit",
    }).expect(200);
    expect(cancelled.body).toMatchObject({
      stage: "cancelled",
      cancelReason: "The client dropped the TV unit",
      next: null,
      actions: [],
    });
    await step(dropped.body.id as string, "advance").expect(409);
    const open = await call("get", `/production-orders?projectId=${projectId}&show=open`, PM).expect(200);
    expect(open.body.items).toEqual([]);
  });
});
