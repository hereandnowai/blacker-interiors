import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const SITE = "req-supervisor@blacker.example";
const DESIGNER = "req-designer@blacker.example";
const MANAGER = "req-manager@blacker.example";
const OUTSIDER = "req-outsider@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const CHOSEN = "3a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
let projectId = "";
let otherProjectId = "";
let contractId = "";
let requestId = "";

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const raise = (body: Record<string, unknown>, email = SITE, project = projectId) =>
  call("post", `/projects/${project}/change-requests`, email).send(body);
const order = (body: Record<string, unknown>, email = MANAGER) =>
  call("post", `/contracts/${contractId}/change-orders`, email).send({
    title: "Loft above the wardrobe",
    lines: [{ description: "Loft, 6 ft", amount: "18000", effect: "add" }],
    ...body,
  });

beforeAll(async () => {
  h = await startApp();
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(DESIGNER, "Deepa Designer", "blacker", "designer");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(OUTSIDER, "Omar Outsider", "blacker", "sales_executive");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Request client ${RUN}` })
    .expect(201);
  const project = async (name: string): Promise<string> =>
    (
      await call("post", "/projects", MANAGER)
        .send({ name: `${name} ${RUN}`, clientId: client.body.id })
        .expect(201)
    ).body.id as string;
  projectId = await project("Request 216/4");
  otherProjectId = await project("Request other");
  for (const email of [SITE, DESIGNER])
    await call("post", `/projects/${projectId}/members`, MANAGER)
      .send({ userId: h.userId(email) })
      .expect(200);
  const quote = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
  const quoteId = quote.body.id as string;
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({
      title: "Bedroom works",
      issueDate: today(),
      validUntil: "2027-03-31",
      rounding: "none",
      sections: [
        { title: "Bedroom", lines: [{ description: "Wardrobe", kind: "lump_sum", amount: "100000" }] },
      ],
    })
    .expect(200);
  await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
  await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
  contractId = (await call("post", `/quotes/${quoteId}/contract`, MANAGER).send({}).expect(201)).body
    .id as string;
  await call("post", `/contracts/${contractId}/sign`, MANAGER)
    .send({ signedByName: "Sangeetha R" })
    .expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("change requests", () => {
  it("are written down by anyone on the project, numbered, and once however often they are sent", async () => {
    const body = {
      id: CHOSEN,
      title: "A loft above the wardrobe",
      details: "Client asked on site",
      askedBy: "client",
    };
    const raised = await raise(body, DESIGNER).expect(200);
    requestId = raised.body.id as string;
    expect(raised.body).toMatchObject({
      id: CHOSEN,
      number: 1,
      title: "A loft above the wardrobe",
      askedBy: "client",
      status: "open",
      changeOrder: null,
      raisedBy: "Deepa Designer",
      // A designer writes it down; taking it up is for whoever writes contracts.
      actions: [],
    });
    await raise({ ...body, title: "Sent again" }, DESIGNER).expect(200);
    const second = await raise({ title: "Change the handle finish", askedBy: "site" }).expect(200);
    expect(second.body).toMatchObject({ number: 2, askedBy: "site", details: null });
    await raise({ title: " " }).expect(400);
    await raise({ title: "Loft", askedBy: "vendor" }).expect(400);
    expect((await raise(body, MANAGER, otherProjectId).expect(409)).body.error.code).toBe("id_taken");
    // Someone who is not on the project neither reads nor writes its requests.
    await raise({ title: "Loft" }, OUTSIDER).expect(404);
    await call("get", `/projects/${projectId}/change-requests`, OUTSIDER).expect(404);
    await call("get", `/change-requests/${requestId}`, UAE_ADMIN, "test-interiors").expect(404);
    const list = await call("get", `/projects/${projectId}/change-requests`, SITE).expect(200);
    expect(list.body.items).toHaveLength(2);
    // The site sees no contracts to write on; the manager does.
    expect(list.body.contracts).toEqual([]);
    const forManager = await call("get", `/projects/${projectId}/change-requests`, MANAGER).expect(200);
    expect(forManager.body.contracts).toMatchObject([{ id: contractId }]);
    expect((forManager.body.items as { actions: string[] }[])[0]?.actions).toEqual(["convert", "decline"]);
  });

  it("are taken up by a change order written on the contract, once", async () => {
    // A request of another project, or one that does not exist, takes the change order down with it.
    expect(
      (await order({ changeRequestId: "018f4e6a-0000-7000-8000-000000000001" }).expect(409)).body.error.code,
    ).toBe("change_request_decided");
    const made = await order({ changeRequestId: requestId }).expect(201);
    const orderId = made.body.id as string;
    const taken = await call("get", `/change-requests/${requestId}`, SITE).expect(200);
    expect(taken.body).toMatchObject({
      status: "converted",
      changeOrder: { id: orderId, contractId, number: "CO-1", status: "draft" },
      decidedBy: "Mani Manager",
      actions: [],
    });
    expect((await order({ changeRequestId: requestId }).expect(409)).body.error.code).toBe(
      "change_request_decided",
    );
    const orders = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.change_orders WHERE contract_id = $1",
      [contractId],
    );
    // The two refused ones left nothing behind.
    expect(orders.rows[0].n).toBe(1);
    // The draft is deleted: the request is open again and can be taken up anew.
    await call("delete", `/change-orders/${orderId}`, MANAGER).expect(200);
    expect((await call("get", `/change-requests/${requestId}`, MANAGER).expect(200)).body).toMatchObject({
      status: "open",
      changeOrder: null,
      actions: ["convert", "decline"],
    });
  });

  it("are declined with a reason by whoever writes contracts, and can be opened again", async () => {
    await call("post", `/change-requests/${requestId}/decline`, SITE).send({ reason: "No" }).expect(403);
    await call("post", `/change-requests/${requestId}/decline`, MANAGER).send({}).expect(400);
    const declined = await call("post", `/change-requests/${requestId}/decline`, MANAGER)
      .send({ reason: "The ceiling is too low for a loft" })
      .expect(200);
    expect(declined.body).toMatchObject({
      status: "declined",
      declineReason: "The ceiling is too low for a loft",
      actions: ["reopen"],
    });
    expect(
      (
        await call("post", `/change-requests/${requestId}/decline`, MANAGER)
          .send({ reason: "Twice" })
          .expect(409)
      ).body.error.code,
    ).toBe("change_request_decided");
    expect((await order({ changeRequestId: requestId }).expect(409)).body.error.code).toBe(
      "change_request_decided",
    );
    const open = await call("post", `/change-requests/${requestId}/reopen`, MANAGER).expect(200);
    expect(open.body).toMatchObject({ status: "open", declineReason: null });
    expect(
      (await call("post", `/change-requests/${requestId}/reopen`, MANAGER).expect(409)).body.error.code,
    ).toBe("change_request_not_declined");
  });
});

describe("visits", () => {
  it("are entered by whoever runs the site, changed while planned, and closed with what came of them", async () => {
    const body = {
      visitOn: "2026-11-05",
      visitTime: "16:30",
      visitors: "Mrs. Sangeetha and her architect",
      purpose: "To see the kitchen before the countertop",
    };
    const add = (visit: Record<string, unknown>, email = SITE) =>
      call("post", `/projects/${projectId}/visits`, email).send(visit);
    await add(body, DESIGNER).expect(403);
    const added = await add({ id: CHOSEN, ...body }).expect(200);
    const visitId = added.body.id as string;
    expect(added.body).toMatchObject({
      id: CHOSEN,
      visitOn: "2026-11-05",
      visitTime: "16:30",
      status: "planned",
      outcome: null,
      enteredBy: "Siva Site",
      actions: ["edit", "done", "cancel"],
    });
    await add({ id: CHOSEN, ...body }).expect(200);
    const second = await add({
      visitOn: "2026-11-12",
      visitors: "Mr. Raghavan",
      purpose: "Handover walk",
    }).expect(200);
    expect(second.body.visitTime).toBeNull();
    for (const bad of [
      { ...body, visitOn: "soon" },
      { ...body, visitTime: "4 pm" },
      { ...body, visitTime: "25:00" },
      { ...body, visitors: " " },
      { ...body, purpose: "" },
    ])
      await add(bad).expect(400);
    const changed = await call("put", `/visits/${visitId}`, SITE)
      .send({ ...body, visitTime: null, visitOn: "2026-11-06" })
      .expect(200);
    expect(changed.body).toMatchObject({ visitOn: "2026-11-06", visitTime: null });
    await call("post", `/visits/${visitId}/done`, SITE).send({}).expect(400);
    const done = await call("post", `/visits/${visitId}/done`, SITE)
      .send({ outcome: "Happy with the kitchen; asked for a taller loft" })
      .expect(200);
    expect(done.body).toMatchObject({
      status: "done",
      outcome: "Happy with the kitchen; asked for a taller loft",
      actions: [],
    });
    // What has taken place is not changed or called off.
    expect((await call("put", `/visits/${visitId}`, SITE).send(body).expect(409)).body.error.code).toBe(
      "visit_not_planned",
    );
    expect(
      (await call("post", `/visits/${visitId}/cancel`, SITE).send({ outcome: "Rain" }).expect(409)).body.error
        .code,
    ).toBe("visit_not_planned");
    const off = await call("post", `/visits/${second.body.id as string}/cancel`, SITE)
      .send({ outcome: "The client is travelling" })
      .expect(200);
    expect(off.body).toMatchObject({ status: "cancelled", outcome: "The client is travelling" });
    const list = await call("get", `/projects/${projectId}/visits`, DESIGNER).expect(200);
    expect(list.body.canAdd).toBe(false);
    expect(
      (list.body.items as { visitOn: string; status: string }[]).map((v) => [v.visitOn, v.status]),
    ).toEqual([
      ["2026-11-12", "cancelled"],
      ["2026-11-06", "done"],
    ]);
    await call("get", `/projects/${projectId}/visits`, OUTSIDER).expect(404);
    await call("get", `/projects/${otherProjectId}/visits`, SITE).expect(404);
  });
});
