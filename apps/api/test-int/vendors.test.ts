import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const BUYER = "ven-buyer@blacker.example";
const ESTIMATOR = "ven-estimator@blacker.example";
const SALES = "ven-sales@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
let vendorId = "";
let otherId = "";
let plywood = "";
let hinge = "";

const call = (
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  email: string,
  tenant = "blacker",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
/** "Today" in India, where the workspace is. */
const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const day = (offset: number): string => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  h = await startApp();
  await h.addUser(BUYER, "Banu Buyer", "blacker", "procurement");
  await h.addUser(ESTIMATOR, "Esther Estimator", "blacker", "estimator");
  await h.addUser(SALES, "Sam Sales", "blacker", "sales_executive");
  const item = async (name: string, category: string, pricing: string, unit: string): Promise<string> =>
    (
      await call("post", "/catalog/items", ESTIMATOR)
        .send({ name: `${name} ${RUN}`, category, pricing, unit })
        .expect(201)
    ).body.id as string;
  plywood = await item("Plywood 18 mm", "material", "area", "sqft");
  hinge = await item("Soft-close hinge", "hardware", "unit", "no");
});

afterAll(async () => {
  await h.close();
});

describe("vendors", () => {
  it("are kept by procurement and read by those who see costs; sales sees nothing of them", async () => {
    await call("get", "/vendors", SALES).expect(403);
    await call("post", "/vendors", ESTIMATOR).send({ name: "Not mine to add" }).expect(403);
    await call("post", "/vendors", BUYER).send({}).expect(400);
    await call("post", "/vendors", BUYER).send({ name: "X", email: "not-an-address" }).expect(400);
    await call("post", "/vendors", BUYER).send({ name: "X", taxNumber: "12" }).expect(400);
    const made = await call("post", "/vendors", BUYER)
      .send({
        name: `Sharon Ply Mart ${RUN}`,
        code: `SPM${RUN}`,
        contactName: "Ravi",
        phone: "+91 98840 11111",
        email: "sales@sharon.example",
        city: "Chennai",
        region: "Tamil Nadu",
        country: "in",
        taxNumber: "33aaacs1234a1z5",
        paymentTerms: "30 days",
        notes: "",
      })
      .expect(201);
    vendorId = made.body.id as string;
    expect(made.body).toMatchObject({
      name: `Sharon Ply Mart ${RUN}`,
      code: `SPM${RUN}`,
      contactName: "Ravi",
      country: "IN",
      taxNumber: "33AAACS1234A1Z5",
      notes: null,
      active: true,
    });
    expect(
      (
        await call("post", "/vendors", BUYER)
          .send({ name: `sharon ply mart ${RUN}` })
          .expect(409)
      ).body.error.code,
    ).toBe("name_taken");
    expect(
      (
        await call("post", "/vendors", BUYER)
          .send({ name: `Other ${RUN}`, code: `spm${RUN}` })
          .expect(409)
      ).body.error.code,
    ).toBe("code_taken");
    otherId = (
      await call("post", "/vendors", BUYER)
        .send({ name: `Hettich Dealer ${RUN}` })
        .expect(201)
    ).body.id as string;

    const found = await call("get", `/vendors?q=${encodeURIComponent(`sharon ${RUN}`)}`, ESTIMATOR).expect(
      200,
    );
    expect(found.body.items.map((v: { id: string }) => v.id)).toEqual([vendorId]);
    expect((await call("get", `/vendors/${vendorId}`, ESTIMATOR).expect(200)).body.city).toBe("Chennai");
    await call("get", "/vendors?show=some", BUYER).expect(400);
    // Another workspace does not see it, and is free to use the same name.
    await call("get", `/vendors/${vendorId}`, UAE_ADMIN, "test-interiors").expect(404);
    await call("patch", `/vendors/${vendorId}`, UAE_ADMIN, "test-interiors")
      .send({ name: "Mine" })
      .expect(404);
    await call("post", "/vendors", UAE_ADMIN, "test-interiors")
      .send({ name: `Sharon Ply Mart ${RUN}` })
      .expect(201);
  });

  it("are changed field by field, and switched off rather than lost", async () => {
    await call("patch", `/vendors/${vendorId}`, ESTIMATOR).send({ city: "Madurai" }).expect(403);
    await call("patch", `/vendors/${vendorId}`, BUYER).send({}).expect(400);
    const changed = await call("patch", `/vendors/${vendorId}`, BUYER)
      .send({ contactName: "Ravi Kumar", paymentTerms: null })
      .expect(200);
    expect(changed.body).toMatchObject({ contactName: "Ravi Kumar", paymentTerms: null, city: "Chennai" });
    expect(
      (
        await call("patch", `/vendors/${vendorId}`, BUYER)
          .send({ name: `Hettich Dealer ${RUN}` })
          .expect(409)
      ).body.error.code,
    ).toBe("name_taken");
    await call("patch", `/vendors/${otherId}`, BUYER).send({ active: false }).expect(200);
    const active = await call("get", `/vendors?show=active&q=${RUN}`, BUYER).expect(200);
    expect(active.body.items.map((v: { id: string }) => v.id)).toEqual([vendorId]);
    const audit = await h.pool.query(
      "SELECT action FROM app.audit_events WHERE entity_type='vendor' AND entity_id=$1 ORDER BY created_at",
      [vendorId],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      "POST /vendors",
      "PATCH /vendors/:id",
    ]);
  });

  it("charge by the pack from a day on; what one unit comes to is worked out for comparing", async () => {
    const set = (id: string, body: Record<string, unknown>, email = BUYER) =>
      call("put", `/vendors/${id}/prices`, email).send({
        catalogItemId: plywood,
        currency: "INR",
        priceMinor: 240000,
        packSize: "32",
        validFrom: day(-30),
        ...body,
      });
    await set(vendorId, {}, ESTIMATOR).expect(403);
    await set(vendorId, { packSize: "0" }).expect(400);
    await set(vendorId, { packSize: "1.2345" }).expect(400);
    await set(vendorId, { priceMinor: -1 }).expect(400);
    await set(vendorId, { validFrom: "soon" }).expect(400);
    expect((await set(vendorId, { catalogItemId: vendorId }).expect(400)).body.error.code).toBe(
      "no_such_item",
    );
    expect((await set(vendorId, { currency: "XXQ" }).expect(400)).body.error.code).toBe("no_such_currency");
    await set(plywood, {}).expect(404);

    // A sheet of 32 sq.ft at 2,400.00 is 75.00 a sq.ft.
    const first = await set(vendorId, { packLabel: "8 x 4 sheet", leadDays: 3, minPacks: "5" }).expect(200);
    expect(first.body).toMatchObject({
      vendorId,
      catalogItemId: plywood,
      itemName: `Plywood 18 mm ${RUN}`,
      itemUnit: "sqft",
      priceMinor: 240000,
      packSize: "32",
      packLabel: "8 x 4 sheet",
      minPacks: "5",
      leadDays: 3,
      validFrom: day(-30),
      current: true,
      unitPriceMinor: 7500,
    });
    // A newer price from today on, and one that starts next month.
    await set(vendorId, { priceMinor: 256000, validFrom: today() }).expect(200);
    await set(vendorId, { priceMinor: 270000, validFrom: day(30) }).expect(200);
    // A box of 50 hinges at 1,250.00 is 25.00 each.
    await set(vendorId, {
      catalogItemId: hinge,
      priceMinor: 125000,
      packSize: "50",
      packLabel: "Box of 50",
      vendorCode: "HT-9955",
    }).expect(200);
    const list = await call("get", `/vendors/${vendorId}/prices`, ESTIMATOR).expect(200);
    expect(list.body.today).toBe(today());
    expect(
      list.body.items.map(
        (p: { itemName: string; priceMinor: number; current: boolean; unitPriceMinor: number }) => [
          p.itemName.replace(` ${RUN}`, ""),
          p.priceMinor,
          p.current,
          p.unitPriceMinor,
        ],
      ),
    ).toEqual([
      ["Plywood 18 mm", 270000, false, 8438],
      ["Plywood 18 mm", 256000, true, 8000],
      ["Plywood 18 mm", 240000, false, 7500],
      ["Soft-close hinge", 125000, true, 2500],
    ]);
    // The same item and day again replaces what was written.
    const again = await set(vendorId, { priceMinor: 255000, validFrom: today() }).expect(200);
    expect(again.body).toMatchObject({ priceMinor: 255000, current: true, unitPriceMinor: 7969 });
    expect((await call("get", `/vendors/${vendorId}/prices`, BUYER).expect(200)).body.items).toHaveLength(4);
    await call("get", `/vendors/${vendorId}/prices`, SALES).expect(403);
    await call("get", `/vendors/${vendorId}/prices`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("are compared for an item: today's price of each vendor that is switched on, the cheapest unit first", async () => {
    // The other vendor sells the same plywood by the square foot, cheaper, but is switched off.
    await call("put", `/vendors/${otherId}/prices`, BUYER)
      .send({ catalogItemId: plywood, currency: "INR", priceMinor: 7000, packSize: "1", validFrom: day(-5) })
      .expect(200);
    const offers = () => call("get", `/catalog/items/${plywood}/vendor-prices`, ESTIMATOR).expect(200);
    expect((await offers()).body.items.map((p: { vendorId: string }) => p.vendorId)).toEqual([vendorId]);
    await call("patch", `/vendors/${otherId}`, BUYER).send({ active: true }).expect(200);
    expect(
      (await offers()).body.items.map((p: { vendorId: string; unitPriceMinor: number }) => [
        p.vendorId,
        p.unitPriceMinor,
      ]),
    ).toEqual([
      [otherId, 7000],
      [vendorId, 7969],
    ]);
    await call("get", `/catalog/items/${plywood}/vendor-prices`, SALES).expect(403);
    await call("get", `/catalog/items/${vendorId}/vendor-prices`, ESTIMATOR).expect(404);
    await call("get", `/catalog/items/${plywood}/vendor-prices`, UAE_ADMIN, "test-interiors").expect(404);
  });

  it("lose a price, or go with all their prices", async () => {
    const list = (await call("get", `/vendors/${vendorId}/prices`, BUYER).expect(200)).body.items as {
      id: string;
    }[];
    const one = list[0]?.id ?? "";
    await call("delete", `/vendors/${vendorId}/prices/${one}`, ESTIMATOR).expect(403);
    await call("delete", `/vendors/${otherId}/prices/${one}`, BUYER).expect(404);
    expect((await call("delete", `/vendors/${vendorId}/prices/${one}`, BUYER).expect(200)).body).toEqual({
      id: one,
    });
    await call("delete", `/vendors/${vendorId}/prices/${one}`, BUYER).expect(404);
    await call("delete", `/vendors/${vendorId}`, ESTIMATOR).expect(403);
    await call("delete", `/vendors/${vendorId}`, BUYER).expect(200);
    await call("get", `/vendors/${vendorId}`, BUYER).expect(404);
    await call("delete", `/vendors/${vendorId}`, BUYER).expect(404);
    const offers = await call("get", `/catalog/items/${plywood}/vendor-prices`, ESTIMATOR).expect(200);
    expect(offers.body.items.map((p: { vendorId: string }) => p.vendorId)).toEqual([otherId]);
  });
});
