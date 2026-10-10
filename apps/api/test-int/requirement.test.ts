import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const MANAGER = "req-manager@blacker.example";
const ESTIMATOR = "req-estimator@blacker.example";
const BUYER = "req-buyer@blacker.example";
const SITE = "req-site@blacker.example";
const SALES = "req-sales@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
let siteUser = "";
let projectId = "";
let quoteId = "";
let wardrobe = "";
let loft = "";
let plywood = "";
let hinge = "";

const call = (method: "get" | "post" | "put", path: string, email: string, tenant = "blacker") =>
  h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const recipe = (itemId: string, materials: unknown[], email = ESTIMATOR) =>
  call("put", `/catalog/items/${itemId}/recipe`, email).send({ materials });
interface Need {
  materialId: string;
  name: string;
  unit: string;
  net: string;
  quantity: string;
  issued: string;
  atSite: string;
  onHand: string;
  short: string;
}
const needed = async (email = BUYER) =>
  (await call("get", `/projects/${projectId}/material-requirement`, email).expect(200)).body as {
    quotes: { number: string; versionNo: number }[];
    needs: Need[];
    skipped: { section: string; description: string; reason: string }[];
    unlinked: number;
  };

beforeAll(async () => {
  h = await startApp();
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(ESTIMATOR, "Esther Estimator", "blacker", "estimator");
  await h.addUser(BUYER, "Banu Buyer", "blacker", "procurement");
  siteUser = await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(SALES, "Sam Sales", "blacker", "sales_executive");
  const item = async (name: string, category: string, pricing: string, unit: string): Promise<string> =>
    (
      await call("post", "/catalog/items", ESTIMATOR)
        .send({ name: `${name} ${RUN}`, category, pricing, unit })
        .expect(201)
    ).body.id as string;
  wardrobe = await item("Wardrobe", "module", "area", "sqft");
  loft = await item("Loft", "module", "area", "sqft");
  plywood = await item("Plywood 18 mm", "material", "unit", "sheet");
  hinge = await item("Soft-close hinge", "hardware", "unit", "no");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Requirement client ${RUN}` })
    .expect(201);
  projectId = (
    await call("post", "/projects", MANAGER)
      .send({ name: `Requirement 216/4 ${RUN}`, clientId: client.body.id })
      .expect(201)
  ).body.id as string;
  // The buyer works on this project; the site supervisor is put on it later.
  const buyer = (await h.pool.query("SELECT id FROM platform.users WHERE email=$1", [BUYER])).rows[0]
    .id as string;
  await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId: buyer }).expect(200);
  const quote = await call("post", `/projects/${projectId}/quotes`, MANAGER).send({}).expect(201);
  quoteId = quote.body.id as string;
  const line = (description: string, more: Record<string, unknown>) => ({
    description,
    rate: "1350",
    ...more,
  });
  await call("put", `/quotes/${quoteId}`, MANAGER)
    .send({
      title: "Bedrooms",
      issueDate: day(0),
      validUntil: day(15),
      rounding: "none",
      sections: [
        {
          title: "Master bedroom",
          lines: [
            // 8 ft by 7 ft is 56 sq.ft; 6.5 by 6.5 is 42.25.
            line("Wardrobe", {
              kind: "measured",
              width: "8",
              height: "7",
              unit: "sqft",
              catalogItemId: wardrobe,
            }),
            line("Loft", { kind: "measured", width: "7", height: "3.5", unit: "sqft", catalogItemId: loft }),
          ],
        },
        {
          title: "Guest bedroom",
          lines: [
            line("Wardrobe", {
              kind: "measured",
              width: "6.5",
              height: "6.5",
              unit: "sqft",
              catalogItemId: wardrobe,
            }),
            // Picked from the catalogue, but without a quantity in the item's own unit.
            { description: "Wardrobe fittings", kind: "lump_sum", amount: "5000", catalogItemId: wardrobe },
            line("Wardrobe shutters", { kind: "count", quantity: "4", unit: "no", catalogItemId: wardrobe }),
            // Typed by hand.
            { description: "Painting", kind: "lump_sum", amount: "12000" },
          ],
        },
      ],
    })
    .expect(200);
});

afterAll(async () => {
  await h.close();
});

describe("recipes", () => {
  it("say what one unit of an item uses of each material, and are kept by whoever keeps the catalogue", async () => {
    const empty = await call("get", `/catalog/items/${wardrobe}/recipe`, BUYER).expect(200);
    expect(empty.body).toEqual({
      catalogItemId: wardrobe,
      itemName: `Wardrobe ${RUN}`,
      itemUnit: "sqft",
      materials: [],
    });
    const good = [
      { materialId: plywood, perUnit: "0.045", wastagePercent: "5" },
      { materialId: hinge, perUnit: "0.5" },
    ];
    await recipe(wardrobe, good, BUYER).expect(403);
    await recipe(wardrobe, good, SALES).expect(403);
    for (const bad of [
      [{ materialId: plywood, perUnit: "0" }],
      [{ materialId: plywood, perUnit: "0.00001" }],
      [{ materialId: plywood, perUnit: "1", wastagePercent: "100.5" }],
      [
        { materialId: plywood, perUnit: "1" },
        { materialId: plywood, perUnit: "2" },
      ],
      [{ materialId: "plywood", perUnit: "1" }],
    ])
      await recipe(wardrobe, bad).expect(400);
    expect(
      (await recipe(wardrobe, [{ materialId: wardrobe, perUnit: "1" }]).expect(400)).body.error.code,
    ).toBe("own_material");
    expect(
      (await recipe(wardrobe, [{ materialId: projectId, perUnit: "1" }]).expect(400)).body.error.code,
    ).toBe("no_such_material");
    await recipe(projectId, good).expect(404);

    const saved = await recipe(wardrobe, good).expect(200);
    expect(saved.body.materials).toEqual([
      {
        materialId: plywood,
        name: `Plywood 18 mm ${RUN}`,
        code: null,
        category: "material",
        unit: "sheet",
        perUnit: "0.045",
        wastagePercent: "5",
      },
      {
        materialId: hinge,
        name: `Soft-close hinge ${RUN}`,
        code: null,
        category: "hardware",
        unit: "no",
        perUnit: "0.5",
        wastagePercent: "0",
      },
    ]);
    // Written as a whole: what was there is replaced, and an empty list takes it away.
    expect((await recipe(loft, good).expect(200)).body.materials).toHaveLength(2);
    expect((await recipe(loft, []).expect(200)).body.materials).toEqual([]);
    await call("get", `/catalog/items/${wardrobe}/recipe`, UAE_ADMIN, "test-interiors").expect(404);
    const audit = await h.pool.query(
      "SELECT count(*)::int AS n FROM app.audit_events WHERE entity_type='catalog_recipe' AND entity_id=$1",
      [wardrobe],
    );
    expect(audit.rows[0].n).toBe(1);
  });
});

describe("what a project needs", () => {
  it("is nothing until a quote is accepted", async () => {
    expect(await needed()).toEqual({ quotes: [], needs: [], skipped: [], unlinked: 0 });
  });

  it("is the accepted quote's quantities times the recipes, with wastage, worked out exactly", async () => {
    await call("post", `/quotes/${quoteId}/issue`, MANAGER).send({ version: 1 }).expect(200);
    await call("post", `/quotes/${quoteId}/accept`, MANAGER).send({ version: 1 }).expect(200);
    const need = await needed();
    expect(need.quotes).toHaveLength(1);
    expect(need.quotes[0]).toMatchObject({ versionNo: 1 });
    // 98.25 sq.ft of wardrobe: 4.42125 sheets, 4.6423125 with 5% on top, rounded up; and 49.125 hinges.
    expect(need.needs).toEqual([
      {
        materialId: plywood,
        name: `Plywood 18 mm ${RUN}`,
        code: null,
        category: "material",
        unit: "sheet",
        net: "4.421",
        quantity: "4.643",
        issued: "0",
        atSite: "0",
        onHand: "0",
        short: "4.643",
        onOrder: "0",
        toOrder: "4.643",
      },
      {
        materialId: hinge,
        name: `Soft-close hinge ${RUN}`,
        code: null,
        category: "hardware",
        unit: "no",
        net: "49.125",
        quantity: "49.125",
        issued: "0",
        atSite: "0",
        onHand: "0",
        short: "49.125",
        onOrder: "0",
        toOrder: "49.125",
      },
    ]);
    // What adds nothing is said, with the reason; a line typed by hand is only counted.
    expect(need.skipped).toEqual([
      {
        quoteNumber: need.quotes[0]?.number,
        section: "Master bedroom",
        description: "Loft",
        reason: "no_recipe",
      },
      {
        quoteNumber: need.quotes[0]?.number,
        section: "Guest bedroom",
        description: "Wardrobe fittings",
        reason: "no_quantity",
      },
      {
        quoteNumber: need.quotes[0]?.number,
        section: "Guest bedroom",
        description: "Wardrobe shutters",
        reason: "unit_differs",
      },
    ]);
    expect(need.unlinked).toBe(1);
  });

  it("is set against what went to the project and what its site holds", async () => {
    const store = (
      await call("post", "/stock/locations", BUYER)
        .send({ name: `Requirement store ${RUN}` })
        .expect(201)
    ).body.id as string;
    const move = (body: Record<string, unknown>) =>
      call("post", "/stock/movements", BUYER).send({ locationId: store, catalogItemId: plywood, ...body });
    await move({ kind: "opening", quantity: "10" }).expect(201);
    await call("post", "/stock/transfers", BUYER)
      .send({ fromLocationId: store, toSiteOfProjectId: projectId, catalogItemId: plywood, quantity: "2" })
      .expect(201);
    await move({ kind: "issue", quantity: "1.5", projectId }).expect(201);
    await move({ kind: "issue", quantity: "0.25", projectId }).expect(201);
    await move({ kind: "return", quantity: "0.25", projectId }).expect(201);
    const [sheet, hinges] = (await needed()).needs;
    // 4.643 needed; 1.5 went to the work and 2 are at the site; the stores still hold 6.5 of the 8.5 on hand.
    expect(sheet).toMatchObject({
      quantity: "4.643",
      issued: "1.5",
      atSite: "2",
      onHand: "8.5",
      short: "1.143",
    });
    expect(hinges).toMatchObject({ issued: "0", atSite: "0", onHand: "0", short: "49.125" });
    // One more sheet is ordered for the project: it is on its way, and less is left to order.
    const vendor = (
      await call("post", "/vendors", BUYER)
        .send({ name: `Requirement vendor ${RUN}` })
        .expect(201)
    ).body.id as string;
    const po = await call("post", "/purchase-orders", BUYER)
      .send({
        vendorId: vendor,
        projectId,
        lines: [{ catalogItemId: plywood, packs: "1", priceMinor: 240000 }],
      })
      .expect(201);
    expect((await needed()).needs[0]).toMatchObject({ onOrder: "0", toOrder: "1.143" }); // a draft orders nothing
    await call("post", `/purchase-orders/${po.body.id as string}/order`, BUYER)
      .send({})
      .expect(200);
    expect((await needed()).needs[0]).toMatchObject({ short: "1.143", onOrder: "1", toOrder: "0.143" });
    // It arrives at the site: no longer on order, and now at the site.
    await call("post", `/purchase-orders/${po.body.id as string}/receipts`, BUYER)
      .send({
        lines: [{ lineId: (po.body.lines as { id: string }[])[0]?.id, packs: "1" }],
        siteOfProjectId: projectId,
      })
      .expect(201);
    expect((await needed()).needs[0]).toMatchObject({
      atSite: "3",
      short: "0.143",
      onOrder: "0",
      toOrder: "0.143",
    });
    // More than is needed is not a need below nothing.
    await move({ kind: "issue", quantity: "4", projectId }).expect(201);
    expect((await needed()).needs[0]).toMatchObject({ issued: "5.5", short: "0", toOrder: "0" });
  });

  it("is for those who see stock and can see the project", async () => {
    await call("get", `/projects/${projectId}/material-requirement`, SALES).expect(403);
    await call("get", `/projects/${projectId}/material-requirement`, SITE).expect(404);
    await call("post", `/projects/${projectId}/members`, MANAGER).send({ userId: siteUser }).expect(200);
    expect((await needed(SITE)).needs).toHaveLength(2);
    await call("get", `/projects/${projectId}/material-requirement`, UAE_ADMIN, "test-interiors").expect(404);
    await call("get", "/projects/not-an-id/material-requirement", BUYER).expect(400);
  });
});
