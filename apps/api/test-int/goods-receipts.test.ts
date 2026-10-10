import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const BUYER = "grn-buyer@blacker.example";
const PM = "grn-pm@blacker.example";
const SITE = "grn-site@blacker.example";
const SALES = "grn-sales@blacker.example";
const ESTIMATOR = "grn-estimator@blacker.example";
const MANAGER = "grn-manager@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
let vendorId = "";
let storeId = "";
let spareStore = "";
let projectId = "";
let plywood = "";
let hinge = "";
let orderId = "";
let plyLine = "";
let hingeLine = "";

const call = (method: "get" | "post" | "put" | "patch", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
/** "Today" in India, where the workspace is. */
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const day = (offset: number): string => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const receive = (body: Record<string, unknown>, email = BUYER, id = orderId) =>
  call("post", `/purchase-orders/${id}/receipts`, email).send(body);
const sendBack = (body: Record<string, unknown>, email = BUYER, id = orderId) =>
  call("post", `/purchase-orders/${id}/returns`, email).send({
    locationId: storeId,
    reason: "Damaged",
    ...body,
  });
interface OrderBody {
  status: string;
  actions: string[];
  lines: { id: string; catalogItemId: string; packs: string; receivedPacks: string; toComePacks: string }[];
}
const order = async (email = BUYER, id = orderId): Promise<OrderBody> =>
  (await call("get", `/purchase-orders/${id}`, email).expect(200)).body as OrderBody;
const onHand = async (itemId: string): Promise<[string, string][]> =>
  (
    (await call("get", `/stock/items/${itemId}`, BUYER).expect(200)).body.places as {
      locationName: string;
      quantity: string;
    }[]
  ).map((p) => [p.locationName.replace(` ${RUN}`, ""), p.quantity]);

beforeAll(async () => {
  h = await startApp();
  await h.addUser(BUYER, "Banu Buyer", "blacker", "procurement");
  await h.addUser(PM, "Prem Manager", "blacker", "project_manager");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(SALES, "Sam Sales", "blacker", "sales_executive");
  await h.addUser(ESTIMATOR, "Esther Estimator", "blacker", "estimator");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  const item = async (name: string, category: string, pricing: string, unit: string): Promise<string> =>
    (
      await call("post", "/catalog/items", ESTIMATOR)
        .send({ name: `${name} ${RUN}`, category, pricing, unit })
        .expect(201)
    ).body.id as string;
  // Plywood is kept by the square foot and bought by the sheet of 32; hinges by the piece, in boxes of 50.
  plywood = await item("Plywood 18 mm", "material", "area", "sqft");
  hinge = await item("Soft-close hinge", "hardware", "unit", "no");
  vendorId = (
    await call("post", "/vendors", BUYER)
      .send({ name: `Sharon Ply ${RUN}` })
      .expect(201)
  ).body.id as string;
  storeId = (
    await call("post", "/stock/locations", BUYER)
      .send({ name: `Main store ${RUN}` })
      .expect(201)
  ).body.id as string;
  spareStore = (
    await call("post", "/stock/locations", BUYER)
      .send({ name: `Godown ${RUN}` })
      .expect(201)
  ).body.id as string;
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `GRN client ${RUN}` })
    .expect(201);
  projectId = (
    await call("post", "/projects", MANAGER)
      .send({ name: `GRN 216/4 ${RUN}`, clientId: client.body.id })
      .expect(201)
  ).body.id as string;
  const made = await call("post", "/purchase-orders", BUYER)
    .send({
      vendorId,
      projectId,
      deliverToLocationId: storeId,
      lines: [
        { catalogItemId: plywood, packs: "12", packSize: "32", packLabel: "8 x 4 sheet", priceMinor: 240000 },
        { catalogItemId: hinge, packs: "2.5", packSize: "50", packLabel: "Box of 50", priceMinor: 125050 },
      ],
    })
    .expect(201);
  orderId = made.body.id as string;
  [plyLine, hingeLine] = (made.body.lines as { id: string }[]).map((l) => l.id) as [string, string];
});

afterAll(async () => {
  await h.close();
});

describe("goods received", () => {
  it("are recorded against an order that was placed, by whoever keeps the stock", async () => {
    const delivery = { lines: [{ lineId: plyLine, packs: "5" }] };
    expect((await receive(delivery).expect(409)).body.error.code).toBe("purchase_order_wrong_state"); // a draft
    expect((await order()).actions).not.toContain("receive");
    await call("post", `/purchase-orders/${orderId}/order`, BUYER).send({}).expect(200);
    expect((await order()).actions).toEqual(["receive", "close"]);
    await receive(delivery, SALES).expect(403);
    await receive(delivery, ESTIMATOR).expect(403);
    await receive(delivery, UAE_ADMIN).expect(403);
    await receive({ lines: [] }).expect(400);
    await receive({ lines: [{ lineId: plyLine, packs: "0" }] }).expect(400);
    await receive({ lines: [delivery.lines[0], delivery.lines[0]] }).expect(400); // a line twice
    await receive({ ...delivery, locationId: storeId, siteOfProjectId: projectId }).expect(400);
    expect((await receive({ lines: [{ lineId: orderId, packs: "1" }] }).expect(400)).body.error.code).toBe(
      "no_such_line",
    );
    expect((await receive({ ...delivery, receivedOn: day(1) }).expect(409)).body.error.code).toBe(
      "received_in_future",
    );
    expect(
      (await receive({ lines: [{ lineId: plyLine, packs: "12.001" }] }).expect(409)).body.error.code,
    ).toBe("too_many");
    // Nothing of what was refused is in stock.
    expect(await onHand(plywood)).toEqual([]);
  });

  it("in a first delivery make the order partly received, and put the goods into the store", async () => {
    const first = await receive({
      lines: [
        { lineId: plyLine, packs: "5" },
        { lineId: hingeLine, packs: "1" },
      ],
      receivedOn: day(-1),
      vendorBillNumber: "SB/101",
      vendorBillDate: day(-1),
      note: "First lorry",
    }).expect(201);
    expect(first.body).toMatchObject({ status: "part_received" });
    expect(first.body.number).toMatch(/^GRN\/\d\d-\d\d\/\d{4}$/);
    // Five sheets of 32 sq.ft, and one box of 50.
    expect(await onHand(plywood)).toEqual([["Main store", "160"]]);
    expect(await onHand(hinge)).toEqual([["Main store", "50"]]);
    const now = await order();
    expect(now.status).toBe("part_received");
    expect(now.lines.map((l) => [l.packs, l.receivedPacks, l.toComePacks])).toEqual([
      ["12", "5", "7"],
      ["2.5", "1", "1.5"],
    ]);
    expect(now.actions).toEqual(["receive", "return_goods", "close"]);
    // Not more than is still to come.
    expect((await receive({ lines: [{ lineId: plyLine, packs: "7.5" }] }).expect(409)).body.error.code).toBe(
      "too_many",
    );
    // An order that was partly received is not cancelled any more.
    expect(
      (await call("post", `/purchase-orders/${orderId}/cancel`, PM).send({ reason: "Late" }).expect(409)).body
        .error.code,
    ).toBe("purchase_order_wrong_state");
  });

  it("in a second delivery complete the order; what one unit cost is kept with the stock", async () => {
    // The project manager keeps stock too; this lorry goes to the other store.
    const second = await receive(
      {
        lines: [
          { lineId: plyLine, packs: "7" },
          { lineId: hingeLine, packs: "1.5" },
        ],
        locationId: spareStore,
      },
      PM,
    ).expect(201);
    expect(second.body.status).toBe("received");
    expect(Number((second.body.number as string).slice(-4))).toBeGreaterThan(0);
    expect(await onHand(plywood)).toEqual([
      ["Godown", "224"],
      ["Main store", "160"],
    ]);
    expect(await onHand(hinge)).toEqual([
      ["Godown", "75"],
      ["Main store", "50"],
    ]);
    const done = await order();
    expect(done.lines.map((l) => l.toComePacks)).toEqual(["0", "0"]);
    expect(done.actions).toEqual(["return_goods"]);
    expect((await receive({ lines: [{ lineId: plyLine, packs: "1" }] }).expect(409)).body.error.code).toBe(
      "purchase_order_wrong_state",
    );
    // 2,400.00 for 32 sq.ft is 75.00 a sq.ft: the last price and the average, for those who see costs.
    const stock = await call("get", `/stock/items/${plywood}`, BUYER).expect(200);
    expect(stock.body.cost).toEqual({ currency: "INR", lastMinor: 7500, averageMinor: 7500 });
    expect(stock.body.quantity).toBe("384");
    expect((await call("get", `/stock/items/${plywood}`, SITE).expect(200)).body.cost).toBeNull();
    // 1,250.50 for 50 is 25.01 each.
    expect((await call("get", `/stock/items/${hinge}`, BUYER).expect(200)).body.cost).toMatchObject({
      lastMinor: 2501,
      averageMinor: 2501,
    });
  });

  it("can go back to the vendor: out of the place they are in, and to come again", async () => {
    await sendBack({ lines: [{ lineId: plyLine, packs: "2" }] }, SALES).expect(403);
    await sendBack({ lines: [{ lineId: plyLine, packs: "2" }], reason: "" }).expect(400);
    expect(
      (await sendBack({ lines: [{ lineId: plyLine, packs: "12.5" }] }).expect(409)).body.error.code,
    ).toBe("too_many");
    // The main store holds five sheets' worth: six cannot go back from there.
    expect((await sendBack({ lines: [{ lineId: plyLine, packs: "6" }] }).expect(409)).body.error.code).toBe(
      "not_enough",
    );
    const back = await sendBack({
      lines: [{ lineId: plyLine, packs: "2" }],
      reason: "Two sheets damaged",
    }).expect(201);
    expect(back.body.status).toBe("part_received");
    expect(await onHand(plywood)).toEqual([
      ["Godown", "224"],
      ["Main store", "96"],
    ]);
    const now = await order();
    expect(now.lines[0]).toMatchObject({ receivedPacks: "10", toComePacks: "2" });
    expect(now.actions).toEqual(["receive", "return_goods", "close"]);
    // What stock costs is not moved by what goes back.
    expect((await call("get", `/stock/items/${plywood}`, BUYER).expect(200)).body.cost).toMatchObject({
      averageMinor: 7500,
    });
  });

  it("leave in stock exactly what arrived, less what went back and what was issued", async () => {
    await call("post", "/stock/movements", BUYER)
      .send({ kind: "issue", locationId: storeId, catalogItemId: plywood, quantity: "64.5", projectId })
      .expect(201);
    // 384 arrived, 64 went back, 64.5 went to the project.
    const stock = await call("get", `/stock/items/${plywood}`, BUYER).expect(200);
    expect(stock.body.quantity).toBe("255.5");
    expect(await onHand(plywood)).toEqual([
      ["Godown", "224"],
      ["Main store", "31.5"],
    ]);
    expect(
      (stock.body.movements as { kind: string; quantity: string; note: string | null }[]).map((m) => [
        m.kind,
        m.quantity,
      ]),
    ).toEqual([
      ["issue", "-64.5"],
      ["vendor_return", "-64"],
      ["receipt", "224"],
      ["receipt", "160"],
    ]);
    const list = await call("get", `/purchase-orders/${orderId}/receipts`, PM).expect(200);
    expect(
      (
        list.body.items as {
          kind: string;
          place: { name: string };
          lines: { packs: string; quantity: string }[];
        }[]
      ).map((r) => [
        r.kind,
        r.place.name.replace(` ${RUN}`, ""),
        r.lines.map((l) => `${l.packs}=${l.quantity}`).join(","),
      ]),
    ).toEqual([
      ["receipt", "Main store", "5=160,1=50"],
      ["receipt", "Godown", "7=224,1.5=75"],
      ["return", "Main store", "2=64"],
    ]);
    expect(list.body.items[0]).toMatchObject({
      vendorBillNumber: "SB/101",
      vendorBillDate: day(-1),
      receivedOn: day(-1),
      note: "First lorry",
      createdBy: "Banu Buyer",
    });
    expect(list.body.items[2].note).toBe("Two sheets damaged");
    await call("get", `/purchase-orders/${orderId}/receipts`, SALES).expect(403);
    await call("get", `/purchase-orders/${orderId}/receipts`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("stop when the order is closed: what is still to come is given up, with the reason", async () => {
    await call("post", `/purchase-orders/${orderId}/close`, SITE).send({ reason: "No" }).expect(403);
    await call("post", `/purchase-orders/${orderId}/close`, BUYER).send({}).expect(400);
    const closed = await call("post", `/purchase-orders/${orderId}/close`, BUYER)
      .send({ reason: "The vendor has no more of this batch" })
      .expect(200);
    expect(closed.body).toMatchObject({ status: "closed", actions: ["return_goods"] });
    expect(closed.body.history).toMatchObject({
      closedBy: "Banu Buyer",
      closeReason: "The vendor has no more of this batch",
    });
    expect((await receive({ lines: [{ lineId: plyLine, packs: "1" }] }).expect(409)).body.error.code).toBe(
      "purchase_order_wrong_state",
    );
    expect(
      (await call("post", `/purchase-orders/${orderId}/close`, BUYER).send({ reason: "Twice" }).expect(409))
        .body.error.code,
    ).toBe("purchase_order_wrong_state");
    // A closed order still takes a return of what did arrive, and stays closed.
    const back = await sendBack({ lines: [{ lineId: hingeLine, packs: "0.5" }] }).expect(201);
    expect(back.body.status).toBe("closed");
    expect(await onHand(hinge)).toEqual([
      ["Godown", "75"],
      ["Main store", "25"],
    ]);
    const audit = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type='goods_receipt' AND action LIKE 'POST /purchase-orders/:id/re%'",
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(4);
  });

  it("need a place: the one the order names, another that is given, or the site of a project", async () => {
    const made = await call("post", "/purchase-orders", BUYER)
      .send({ vendorId, lines: [{ catalogItemId: plywood, packs: "3", packSize: "32", priceMinor: 256000 }] })
      .expect(201);
    const id = made.body.id as string;
    const line = (made.body.lines as { id: string }[])[0]?.id ?? "";
    await call("post", `/purchase-orders/${id}/order`, BUYER).send({}).expect(200);
    expect(
      (await receive({ lines: [{ lineId: line, packs: "1" }] }, BUYER, id).expect(400)).body.error.code,
    ).toBe("no_place");
    await receive({ lines: [{ lineId: line, packs: "1" }], siteOfProjectId: projectId }, BUYER, id).expect(
      201,
    );
    expect(await onHand(plywood)).toContainEqual(["GRN 216/4", "32"]);
    // Bought dearer this time: 32 sq.ft at 80.00 on top of 255.5 at 75.00 moves the average.
    const cost = (await call("get", `/stock/items/${plywood}`, BUYER).expect(200)).body.cost as {
      lastMinor: number;
      averageMinor: number;
    };
    expect(cost.lastMinor).toBe(8000);
    expect(cost.averageMinor).toBe(7556); // (255.5 x 75 + 32 x 80) / 287.5 = 75.5565...
    // A place that is switched off takes nothing.
    await call("patch", `/stock/locations/${spareStore}`, BUYER).send({ active: false }).expect(200);
    expect(
      (
        await receive({ lines: [{ lineId: line, packs: "1" }], locationId: spareStore }, BUYER, id).expect(
          409,
        )
      ).body.error.code,
    ).toBe("location_off");
    await call("patch", `/stock/locations/${spareStore}`, BUYER).send({ active: true }).expect(200);
  });

  it("work the same in the UAE workspace, numbered by the calendar year", async () => {
    const uae = (method: "get" | "post", path: string) => call(method, path, UAE_ADMIN, "test-interiors");
    const item = (
      await uae("post", "/catalog/items")
        .send({ name: `Marble ${RUN}`, category: "material", pricing: "unit", unit: "sheet" })
        .expect(201)
    ).body.id as string;
    const vendor = (
      await uae("post", "/vendors")
        .send({ name: `Gulf Stone GRN ${RUN}` })
        .expect(201)
    ).body.id as string;
    const store = (
      await uae("post", "/stock/locations")
        .send({ name: `Dubai store ${RUN}` })
        .expect(201)
    ).body.id as string;
    const made = await uae("post", "/purchase-orders")
      .send({
        vendorId: vendor,
        deliverToLocationId: store,
        lines: [{ catalogItemId: item, packs: "3", priceMinor: 19999 }],
      })
      .expect(201);
    await uae("post", `/purchase-orders/${made.body.id as string}/order`)
      .send({})
      .expect(200);
    const got = await uae("post", `/purchase-orders/${made.body.id as string}/receipts`)
      .send({ lines: [{ lineId: (made.body.lines as { id: string }[])[0]?.id, packs: "3" }] })
      .expect(201);
    expect(got.body.status).toBe("received");
    expect(got.body.number).toMatch(/^GRN\/\d{4}\/\d{4}$/);
    const stock = await uae("get", `/stock/items/${item}`).expect(200);
    expect(stock.body).toMatchObject({
      quantity: "3",
      cost: { currency: "AED", lastMinor: 19999, averageMinor: 19999 },
    });
  });
});
