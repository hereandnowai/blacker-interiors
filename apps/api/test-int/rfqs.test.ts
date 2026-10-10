import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const BUYER = "rfq-buyer@blacker.example";
const SALES = "rfq-sales@blacker.example";
const ESTIMATOR = "rfq-estimator@blacker.example";
const MANAGER = "rfq-manager@blacker.example";
const SUPERVISOR = "rfq-site@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
let plywood = "";
let hinge = "";
let projectId = "";
const vendors: Record<"sharon" | "balaji" | "city" | "delta" | "extra", string> = {
  sharon: "",
  balaji: "",
  city: "",
  delta: "",
  extra: "",
};
let rfqId = "";
let plyLine = "";
let hingeLine = "";
const asked: Record<string, string> = {};

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const answer = (who: string, body: object, email = BUYER) =>
  call("put", `/rfqs/${rfqId}/vendors/${asked[who] ?? ""}/answer`, email).send(body);
interface Asked {
  id: string;
  vendor: { id: string; name: string };
  status: string;
  totalMinor: number | null;
  complete: boolean;
  cheapest: boolean;
  canOrder: boolean;
  order: { id: string; number: string | null; status: string } | null;
  offers: { lineId: string; packs: string; amountMinor: number; lowest: boolean }[];
}
const of = (body: { vendors: Asked[] }, who: keyof typeof vendors): Asked => {
  const found = body.vendors.find((one) => one.vendor.id === vendors[who]);
  if (!found) throw new Error(`${who} was not asked`);
  return found;
};

beforeAll(async () => {
  h = await startApp();
  await h.addUser(BUYER, "Banu Buyer", "blacker", "procurement");
  await h.addUser(SALES, "Sam Sales", "blacker", "sales_executive");
  await h.addUser(ESTIMATOR, "Esther Estimator", "blacker", "estimator");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(SUPERVISOR, "Siva Site", "blacker", "site_supervisor");
  const item = async (name: string, category: string, unit: string): Promise<string> =>
    (
      await call("post", "/catalog/items", ESTIMATOR)
        .send({ name: `${name} ${RUN}`, category, pricing: "unit", unit })
        .expect(201)
    ).body.id as string;
  plywood = await item("RFQ plywood 18 mm", "material", "sheet");
  hinge = await item("RFQ hinge", "hardware", "no");
  for (const [key, name] of [
    ["sharon", "Sharon Ply"],
    ["balaji", "Balaji Timber"],
    ["city", "City Hardware"],
    ["delta", "Delta Boards"],
    ["extra", "Extra Supplies"],
  ] as const) {
    vendors[key] = (
      await call("post", "/vendors", BUYER)
        .send({ name: `${name} ${RUN}` })
        .expect(201)
    ).body.id as string;
  }
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `RFQ client ${RUN}` })
    .expect(201);
  projectId = (
    await call("post", "/projects", MANAGER)
      .send({ name: `RFQ 216/4 ${RUN}`, clientId: client.body.id })
      .expect(201)
  ).body.id as string;
});

afterAll(async () => {
  await h.close();
});

describe("requests for prices", () => {
  it("list what is needed and who is asked, and get a number of their own", async () => {
    const body = {
      projectId,
      neededBy: "2026-11-15",
      notes: "For the kitchen and the wardrobes",
      lines: [
        { catalogItemId: plywood, quantity: "20" },
        { catalogItemId: hinge, quantity: "120" },
      ],
      vendorIds: [vendors.sharon, vendors.balaji, vendors.city],
    };
    await call("post", "/rfqs", SALES).send(body).expect(403);
    // Someone who only reads what is bought cannot ask.
    await call("post", "/rfqs", SUPERVISOR).send(body).expect(403);
    const made = await call("post", "/rfqs", BUYER).send(body).expect(201);
    rfqId = made.body.id as string;
    expect(made.body.number).toMatch(/^RFQ\/\d{2}-\d{2}\/\d{4}$/);
    expect(made.body).toMatchObject({
      status: "open",
      currency: "INR",
      neededBy: "2026-11-15",
      notes: "For the kitchen and the wardrobes",
      project: { id: projectId },
      lineCount: 2,
      vendorCount: 3,
      answeredCount: 0,
      // Nothing to order from until someone answers.
      actions: ["ask", "answer", "close", "delete"],
    });
    expect(made.body.lines).toMatchObject([
      { catalogItemId: plywood, description: `RFQ plywood 18 mm ${RUN}`, unit: "sheet", quantity: "20" },
      { catalogItemId: hinge, description: `RFQ hinge ${RUN}`, unit: "no", quantity: "120" },
    ]);
    [plyLine, hingeLine] = (made.body.lines as { id: string }[]).map((line) => line.id) as [string, string];
    // In the vendors' alphabetical order.
    expect(
      (made.body.vendors as Asked[]).map((one) => [one.vendor.name, one.status, one.totalMinor]),
    ).toEqual([
      [`Balaji Timber ${RUN}`, "asked", null],
      [`City Hardware ${RUN}`, "asked", null],
      [`Sharon Ply ${RUN}`, "asked", null],
    ]);
    for (const one of made.body.vendors as Asked[]) asked[one.vendor.id] = one.id;
    for (const key of Object.keys(vendors) as (keyof typeof vendors)[])
      asked[key] = asked[vendors[key]] ?? "";

    const next = await call("post", "/rfqs", BUYER)
      .send({ lines: [{ catalogItemId: hinge, quantity: "10" }] })
      .expect(201);
    const sequence = (number: string): number => Number(number.split("/")[2]);
    expect(sequence(next.body.number as string)).toBe(sequence(made.body.number as string) + 1);
    expect(next.body).toMatchObject({ project: null, vendorCount: 0, actions: ["ask", "close", "delete"] });
    // One nobody ordered from can be removed.
    await call("delete", `/rfqs/${next.body.id as string}`, SALES).expect(403);
    await call("delete", `/rfqs/${next.body.id as string}`, BUYER).expect(200);
    await call("get", `/rfqs/${next.body.id as string}`, BUYER).expect(404);
    await call("delete", `/rfqs/${next.body.id as string}`, BUYER).expect(404);
  });

  it("refuse what does not add up", async () => {
    const line = { catalogItemId: plywood, quantity: "5" };
    const bad = async (body: unknown, code?: string): Promise<void> => {
      const res = await call("post", "/rfqs", BUYER)
        .send(body as object)
        .expect(400);
      if (code) expect(res.body.error.code).toBe(code);
    };
    await bad({ lines: [] });
    await bad({ lines: [{ catalogItemId: plywood, quantity: "0" }] });
    await bad({ lines: [{ catalogItemId: plywood, quantity: "1.2345" }] });
    await bad({ lines: [line], vendorIds: [vendors.sharon, vendors.sharon] });
    await bad({ lines: [line], neededBy: "soon" });
    await bad({ lines: [line], projectId: "018f4e6a-0000-7000-8000-000000000001" }, "no_such_project");
    await bad(
      { lines: [{ ...line, catalogItemId: "018f4e6a-0000-7000-8000-000000000001" }] },
      "no_such_item",
    );
    await bad({ lines: [line], vendorIds: ["018f4e6a-0000-7000-8000-000000000001"] }, "no_such_vendor");
    await call("patch", `/vendors/${vendors.extra}`, BUYER).send({ active: false }).expect(200);
    const off = await call("post", "/rfqs", BUYER)
      .send({ lines: [line], vendorIds: [vendors.extra] })
      .expect(409);
    expect(off.body.error.code).toBe("vendor_off");
    await call("patch", `/vendors/${vendors.extra}`, BUYER).send({ active: true }).expect(200);
  });

  it("are read by those who see what is bought, and only in their own workspace", async () => {
    await call("get", "/rfqs", SALES).expect(403);
    await call("get", `/rfqs/${rfqId}`, SALES).expect(403);
    await call("get", `/rfqs/${rfqId}`, UAE_ADMIN, "test-interiors").expect(404);
    const theirs = await call("get", "/rfqs", UAE_ADMIN, "test-interiors").expect(200);
    expect((theirs.body.items as { id: string }[]).some((one) => one.id === rfqId)).toBe(false);
    const mine = await call("get", `/rfqs?projectId=${projectId}&status=open`, BUYER).expect(200);
    expect(mine.body.items).toMatchObject([{ id: rfqId, lineCount: 2, vendorCount: 3, answeredCount: 0 }]);
    expect((await call("get", "/rfqs?status=closed", BUYER).expect(200)).body.items).not.toContainEqual(
      expect.objectContaining({ id: rfqId }),
    );
    await call("get", "/rfqs?status=lost", BUYER).expect(400);
  });

  it("take one more vendor, once, and let one go that has not been ordered from", async () => {
    await call("post", `/rfqs/${rfqId}/vendors`, SALES).send({ vendorId: vendors.delta }).expect(403);
    const more = await call("post", `/rfqs/${rfqId}/vendors`, BUYER)
      .send({ vendorId: vendors.delta })
      .expect(200);
    expect(more.body.vendorCount).toBe(4);
    asked.delta = of(more.body, "delta").id;
    const twice = await call("post", `/rfqs/${rfqId}/vendors`, BUYER)
      .send({ vendorId: vendors.delta })
      .expect(409);
    expect(twice.body.error.code).toBe("already_asked");
    const extra = await call("post", `/rfqs/${rfqId}/vendors`, BUYER)
      .send({ vendorId: vendors.extra })
      .expect(200);
    const gone = await call("delete", `/rfqs/${rfqId}/vendors/${of(extra.body, "extra").id}`, BUYER).expect(
      200,
    );
    expect(gone.body.vendorCount).toBe(4);
    await call("delete", `/rfqs/${rfqId}/vendors/${of(extra.body, "extra").id}`, BUYER).expect(404);
  });

  it("set the answers side by side: whole packs that cover what is needed, at each vendor's price", async () => {
    await answer("sharon", { offers: [{ lineId: plyLine, priceMinor: 240000 }] }, SALES).expect(403);
    // Sharon: sheets at 2,400.00 each; hinges at 1,250.00 a box of 50, so three boxes for 120.
    const sharon = await answer("sharon", {
      answeredOn: "2026-10-08",
      leadDays: 4,
      note: "Delivery included",
      offers: [
        { lineId: plyLine, priceMinor: 240000 },
        { lineId: hingeLine, priceMinor: 125000, packSize: "50", packLabel: "Box of 50" },
      ],
    }).expect(200);
    expect(of(sharon.body, "sharon")).toMatchObject({
      status: "answered",
      answeredOn: "2026-10-08",
      leadDays: 4,
      note: "Delivery included",
      totalMinor: 5175000,
      complete: true,
      cheapest: true,
      canOrder: true,
      order: null,
      offers: [
        { lineId: plyLine, packs: "20", amountMinor: 4800000, lowest: true },
        { lineId: hingeLine, packSize: "50", packLabel: "Box of 50", packs: "3", amountMinor: 375000 },
      ],
    });
    expect(sharon.body).toMatchObject({
      answeredCount: 1,
      actions: ["ask", "answer", "order", "close", "delete"],
    });
    // Balaji: sheets at 2,350.00; hinges at 2,300.00 a box of 100, so two boxes. Cheaper as a whole.
    await answer("balaji", {
      offers: [
        { lineId: plyLine, priceMinor: 235000 },
        { lineId: hingeLine, priceMinor: 230000, packSize: "100" },
      ],
    }).expect(200);
    // City sells hinges only, loose at 30.00 each: the least for that line, but not an answer to the whole.
    await answer("city", { offers: [{ lineId: hingeLine, priceMinor: 3000 }] }).expect(200);
    const declined = await answer("delta", { declined: true, note: "Out of stock" }).expect(200);
    const seen = declined.body as { vendors: Asked[]; answeredCount: number };
    expect(seen.answeredCount).toBe(3);
    expect(of(seen, "sharon")).toMatchObject({ totalMinor: 5175000, complete: true, cheapest: false });
    expect(of(seen, "sharon").offers.map((offer) => offer.lowest)).toEqual([false, false]);
    expect(of(seen, "balaji")).toMatchObject({
      totalMinor: 5160000,
      complete: true,
      cheapest: true,
      offers: [
        { lineId: plyLine, packs: "20", amountMinor: 4700000, lowest: true },
        { lineId: hingeLine, packs: "2", amountMinor: 460000, lowest: false },
      ],
    });
    expect(of(seen, "city")).toMatchObject({
      totalMinor: 360000,
      complete: false,
      cheapest: false,
      canOrder: true,
      offers: [{ lineId: hingeLine, packs: "120", amountMinor: 360000, lowest: true }],
    });
    expect(of(seen, "delta")).toMatchObject({
      status: "declined",
      note: "Out of stock",
      totalMinor: null,
      canOrder: false,
      offers: [],
    });
    // Whoever only reads sees the comparison and can do nothing with it.
    const read = await call("get", `/rfqs/${rfqId}`, SUPERVISOR).expect(403);
    expect(read.body.error).toBeDefined();
  });

  it("refuse an answer that does not fit, and keep what was there", async () => {
    const bad = async (body: unknown, code?: string): Promise<void> => {
      const res = await answer("sharon", body as object).expect(400);
      if (code) expect(res.body.error.code).toBe(code);
    };
    await bad({ offers: [] });
    await bad({ declined: true, offers: [{ lineId: plyLine, priceMinor: 1 }] });
    await bad({ offers: [{ lineId: plyLine, priceMinor: -1 }] });
    await bad({ offers: [{ lineId: plyLine, priceMinor: 100, packSize: "0" }] });
    await bad({
      offers: [
        { lineId: plyLine, priceMinor: 100 },
        { lineId: plyLine, priceMinor: 200 },
      ],
    });
    await bad(
      {
        offers: [
          { lineId: plyLine, priceMinor: 100 },
          { lineId: "018f4e6a-0000-7000-8000-000000000001", priceMinor: 100 },
        ],
      },
      "no_such_line",
    );
    await call("put", `/rfqs/${rfqId}/vendors/018f4e6a-0000-7000-8000-000000000001/answer`, BUYER)
      .send({ declined: true })
      .expect(404);
    const after = await call("get", `/rfqs/${rfqId}`, BUYER).expect(200);
    expect(of(after.body, "sharon")).toMatchObject({ totalMinor: 5175000, leadDays: 4 });
  });

  it("make a draft purchase order from the answer that is taken", async () => {
    await call("post", `/rfqs/${rfqId}/vendors/${asked.balaji ?? ""}/order`, SALES).expect(403);
    const none = await call("post", `/rfqs/${rfqId}/vendors/${asked.delta ?? ""}/order`, BUYER).expect(409);
    expect(none.body.error.code).toBe("rfq_no_prices");
    const made = await call("post", `/rfqs/${rfqId}/vendors/${asked.balaji ?? ""}/order`, BUYER).expect(201);
    expect(made.body.rfqId).toBe(rfqId);
    const orderId = made.body.id as string;
    const order = await call("get", `/purchase-orders/${orderId}`, BUYER).expect(200);
    expect(order.body).toMatchObject({
      status: "draft",
      number: null,
      vendor: { id: vendors.balaji },
      project: { id: projectId },
      taxTreatment: "same_state",
      lines: [
        { catalogItemId: plywood, packs: "20", packSize: "1", priceMinor: 235000, amountMinor: 4700000 },
        { catalogItemId: hinge, packs: "2", packSize: "100", priceMinor: 230000, amountMinor: 460000 },
      ],
    });
    // The order's own total carries tax; before tax it is what the comparison said.
    expect(order.body.amounts.taxableMinor).toBe(5160000);
    const seen = await call("get", `/rfqs/${rfqId}`, BUYER).expect(200);
    expect(of(seen.body, "balaji")).toMatchObject({
      order: { id: orderId, number: null, status: "draft" },
      canOrder: false,
    });
    // It cannot be removed any more, and the answer it came from stays as it is.
    expect(seen.body.actions).toEqual(["ask", "answer", "order", "close"]);
    const twice = await call("post", `/rfqs/${rfqId}/vendors/${asked.balaji ?? ""}/order`, BUYER).expect(409);
    expect(twice.body.error.code).toBe("rfq_answer_in_use");
    expect(
      (await answer("balaji", { offers: [{ lineId: plyLine, priceMinor: 1 }] }).expect(409)).body.error.code,
    ).toBe("rfq_answer_in_use");
    expect(
      (await call("delete", `/rfqs/${rfqId}/vendors/${asked.balaji ?? ""}`, BUYER).expect(409)).body.error
        .code,
    ).toBe("rfq_answer_in_use");
    expect((await call("delete", `/rfqs/${rfqId}`, BUYER).expect(409)).body.error.code).toBe("rfq_in_use");
    // What a request names stays: the vendor and the item are switched off, not removed.
    expect((await call("delete", `/vendors/${vendors.city}`, BUYER).expect(409)).body.error.code).toBe(
      "vendor_in_use",
    );
    expect((await call("delete", `/catalog/items/${hinge}`, ESTIMATOR).expect(409)).body.error.code).toBe(
      "item_in_use",
    );
    // A part of the need can be ordered from another vendor too.
    const part = await call("post", `/rfqs/${rfqId}/vendors/${asked.city ?? ""}/order`, BUYER).expect(201);
    const partOrder = await call("get", `/purchase-orders/${part.body.id as string}`, BUYER).expect(200);
    expect(partOrder.body.lines).toMatchObject([{ catalogItemId: hinge, packs: "120", priceMinor: 3000 }]);
    // A draft that is deleted frees its answer again.
    await call("delete", `/purchase-orders/${part.body.id as string}`, BUYER).expect(200);
    const freed = await call("get", `/rfqs/${rfqId}`, BUYER).expect(200);
    expect(of(freed.body, "city")).toMatchObject({ order: null, canOrder: true });
    // So does one that is cancelled: the answer shows it, and another can be made.
    const again = await call("post", `/rfqs/${rfqId}/vendors/${asked.city ?? ""}/order`, BUYER).expect(201);
    await call("post", `/purchase-orders/${again.body.id as string}/cancel`, BUYER)
      .send({ reason: "Bought from Balaji after all" })
      .expect(200);
    const cancelled = await call("get", `/rfqs/${rfqId}`, BUYER).expect(200);
    expect(of(cancelled.body, "city")).toMatchObject({ order: { status: "cancelled" }, canOrder: true });
    const third = await call("post", `/rfqs/${rfqId}/vendors/${asked.city ?? ""}/order`, BUYER).expect(201);
    expect(third.body.id).not.toBe(again.body.id);
    const audit = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type='purchase_order' AND action = 'POST /rfqs/:id/vendors/:askedId/order' AND entity_id = $1",
      [orderId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("close when they are done with, and open again", async () => {
    await call("post", `/rfqs/${rfqId}/close`, SALES).expect(403);
    const closed = await call("post", `/rfqs/${rfqId}/close`, BUYER).expect(200);
    expect(closed.body).toMatchObject({ status: "closed", actions: ["reopen"] });
    expect((closed.body.vendors as Asked[]).every((one) => !one.canOrder)).toBe(true);
    expect((await call("post", `/rfqs/${rfqId}/close`, BUYER).expect(409)).body.error.code).toBe(
      "rfq_closed",
    );
    for (const refused of [
      () => call("post", `/rfqs/${rfqId}/vendors`, BUYER).send({ vendorId: vendors.extra }),
      () => answer("sharon", { declined: true }),
      () => call("delete", `/rfqs/${rfqId}/vendors/${asked.sharon ?? ""}`, BUYER),
      () => call("post", `/rfqs/${rfqId}/vendors/${asked.sharon ?? ""}/order`, BUYER),
    ])
      expect((await refused().expect(409)).body.error.code).toBe("rfq_closed");
    const open = await call("post", `/rfqs/${rfqId}/reopen`, BUYER).expect(200);
    expect(open.body.status).toBe("open");
    expect((await call("post", `/rfqs/${rfqId}/reopen`, BUYER).expect(409)).body.error.code).toBe("rfq_open");
    await call("post", "/rfqs/018f4e6a-0000-7000-8000-000000000001/close", BUYER).expect(404);
    const audit = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type='rfq' AND entity_id = $1",
      [rfqId],
    );
    // Written, one more vendor, one added and removed, four answers, closed, opened again.
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(10);
  });
});
