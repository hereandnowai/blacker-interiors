import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const BUYER = "stk-buyer@blacker.example";
const SITE = "stk-site@blacker.example";
const MANAGER = "stk-manager@blacker.example";
const SALES = "stk-sales@blacker.example";
const ESTIMATOR = "stk-estimator@blacker.example";
const UAE_ADMIN = "admin@test-interiors.example";
const RUN = String(Date.now()).slice(-6);
const STORE = `Main store ${RUN}`;
const PROJECT = `Stock 216/4 ${RUN}`;
let storeId = "";
let projectId = "";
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
const move = (body: Record<string, unknown>, email = BUYER) =>
  call("post", "/stock/movements", email).send({ locationId: storeId, catalogItemId: plywood, ...body });
interface Row {
  catalogItemId: string;
  quantity: string;
  reorderLevel: string | null;
  low: boolean;
  places: { locationName: string; locationKind: string; quantity: string }[];
}
const stockOf = async (itemId: string, email = BUYER): Promise<Row & { movements: { kind: string }[] }> =>
  (await call("get", `/stock/items/${itemId}`, email).expect(200)).body as Row & {
    movements: { kind: string }[];
  };

beforeAll(async () => {
  h = await startApp();
  await h.addUser(BUYER, "Banu Buyer", "blacker", "procurement");
  await h.addUser(SITE, "Siva Site", "blacker", "site_supervisor");
  await h.addUser(MANAGER, "Mani Manager", "blacker", "sales_manager");
  await h.addUser(SALES, "Sam Sales", "blacker", "sales_executive");
  await h.addUser(ESTIMATOR, "Esther Estimator", "blacker", "estimator");
  const item = async (name: string, category: string, unit: string): Promise<string> =>
    (
      await call("post", "/catalog/items", ESTIMATOR)
        .send({ name: `${name} ${RUN}`, category, pricing: "unit", unit })
        .expect(201)
    ).body.id as string;
  // Materials are counted in the units they are bought in: a sheet, a piece.
  plywood = await item("Plywood 18 mm", "material", "sheet");
  hinge = await item("Soft-close hinge", "hardware", "no");
  const client = await call("post", "/clients", MANAGER)
    .send({ kind: "individual", name: `Stock client ${RUN}` })
    .expect(201);
  projectId = (
    await call("post", "/projects", MANAGER).send({ name: PROJECT, clientId: client.body.id }).expect(201)
  ).body.id as string;
});

afterAll(async () => {
  await h.close();
});

describe("stock", () => {
  it("is kept in stores, which those who manage stock add, rename and switch off", async () => {
    await call("get", "/stock/locations", SALES).expect(403);
    await call("post", "/stock/locations", SITE).send({ name: "Mine" }).expect(403);
    await call("post", "/stock/locations", BUYER).send({ name: "" }).expect(400);
    const made = await call("post", "/stock/locations", BUYER).send({ name: STORE }).expect(201);
    storeId = made.body.id as string;
    expect(made.body).toEqual({ id: storeId, name: STORE, kind: "store", projectId: null, active: true });
    expect(
      (await call("post", "/stock/locations", BUYER).send({ name: STORE.toUpperCase() }).expect(409)).body
        .error.code,
    ).toBe("name_taken");
    const spare = await call("post", "/stock/locations", BUYER)
      .send({ name: `Godown ${RUN}` })
      .expect(201);
    await call("patch", `/stock/locations/${spare.body.id as string}`, SITE)
      .send({ active: false })
      .expect(403);
    await call("patch", `/stock/locations/${spare.body.id as string}`, BUYER)
      .send({})
      .expect(400);
    expect(
      (
        await call("patch", `/stock/locations/${spare.body.id as string}`, BUYER)
          .send({ name: STORE })
          .expect(409)
      ).body.error.code,
    ).toBe("name_taken");
    const off = await call("patch", `/stock/locations/${spare.body.id as string}`, BUYER)
      .send({ name: `Old godown ${RUN}`, active: false })
      .expect(200);
    expect(off.body).toMatchObject({ name: `Old godown ${RUN}`, active: false });
    expect(
      (await move({ kind: "opening", quantity: "5", locationId: spare.body.id }).expect(409)).body.error.code,
    ).toBe("location_off");
    // The site supervisor reads; another workspace sees none of it.
    const seen = await call("get", "/stock/locations", SITE).expect(200);
    expect(seen.body.items.map((l: { id: string }) => l.id)).toContain(storeId);
    const theirs = await call("get", "/stock/locations", UAE_ADMIN, "test-interiors").expect(200);
    expect(theirs.body.items.map((l: { id: string }) => l.id)).not.toContain(storeId);
    await call("patch", `/stock/locations/${storeId}`, UAE_ADMIN, "test-interiors")
      .send({ active: false })
      .expect(404);
  });

  it("comes in, goes out to a project and comes back, and is corrected after a count", async () => {
    await move({ kind: "opening", quantity: "40" }, SITE).expect(403);
    await move({ kind: "opening", quantity: "0" }).expect(400);
    await move({ kind: "opening", quantity: "1.2345" }).expect(400);
    await move({ kind: "opening", quantity: "5", locationId: undefined }).expect(400); // no place
    await move({ kind: "opening", quantity: "5", siteOfProjectId: projectId }).expect(400); // two places
    await move({ kind: "issue", quantity: "5" }).expect(400); // an issue names the project
    await move({ kind: "opening", quantity: "5", projectId }).expect(400); // an opening does not
    await move({ kind: "adjustment", quantity: "5" }).expect(400); // which way?
    await move({ kind: "opening", quantity: "5", direction: "in" }).expect(400);
    await move({ kind: "receipt", quantity: "5" }).expect(400); // goods received are not typed in by hand
    expect(
      (await move({ kind: "opening", quantity: "5", movedOn: day(2) }).expect(409)).body.error.code,
    ).toBe("moved_in_future");
    expect(
      (await move({ kind: "opening", quantity: "5", catalogItemId: storeId }).expect(404)).body.error.code,
    ).toBe("no_item");
    expect(
      (await move({ kind: "opening", quantity: "5", locationId: plywood }).expect(404)).body.error.code,
    ).toBe("no_location");
    expect(
      (await move({ kind: "issue", quantity: "5", projectId: storeId }).expect(404)).body.error.code,
    ).toBe("no_project");

    const first = await move({ kind: "opening", quantity: "40", movedOn: day(-3), note: "Counted" }).expect(
      201,
    );
    expect(first.body.id).toMatch(/^[0-9a-f-]{36}$/);
    await move({ kind: "opening", quantity: "250", catalogItemId: hinge }).expect(201);
    await move({ kind: "issue", quantity: "12.5", projectId, note: "Wardrobes" }).expect(201);
    await move({ kind: "return", quantity: "2.125", projectId }).expect(201);
    await move({ kind: "adjustment", quantity: "0.625", direction: "out", note: "Damaged" }).expect(201);
    await move({ kind: "adjustment", quantity: "1", direction: "in", note: "Found one" }).expect(201);
    // 40 - 12.5 + 2.125 - 0.625 + 1, to the third decimal.
    const now = await stockOf(plywood);
    expect(now).toMatchObject({
      catalogItemId: plywood,
      itemName: `Plywood 18 mm ${RUN}`,
      itemUnit: "sheet",
      quantity: "30",
      reorderLevel: null,
      low: false,
      today: today(),
      places: [{ locationId: storeId, locationName: STORE, locationKind: "store", quantity: "30" }],
    });
    expect(now.movements.map((m) => m.kind)).toEqual([
      "adjustment",
      "adjustment",
      "return",
      "issue",
      "opening",
    ]);
    expect((now.movements as unknown as { createdBy: string; note: string }[])[4]).toMatchObject({
      createdBy: "Banu Buyer",
      note: "Counted",
    });
    // Never below nothing.
    expect((await move({ kind: "issue", quantity: "30.001", projectId }).expect(409)).body.error.code).toBe(
      "not_enough",
    );
    expect(
      (
        await move({ kind: "adjustment", quantity: "251", direction: "out", catalogItemId: hinge }).expect(
          409,
        )
      ).body.error.code,
    ).toBe("not_enough");
    expect((await stockOf(plywood)).quantity).toBe("30");
    // The ledger of the project: what went to it and came back.
    const ofProject = await call("get", `/stock/movements?projectId=${projectId}`, SITE).expect(200);
    expect(ofProject.body.items.map((m: { kind: string; quantity: string }) => [m.kind, m.quantity])).toEqual(
      [
        ["return", "2.125"],
        ["issue", "-12.5"],
      ],
    );
    const audit = await h.pool.query(
      "SELECT action, after->>'id' AS id FROM app.audit_events WHERE entity_type='stock_movement' AND entity_id=$1",
      [first.body.id],
    );
    expect(audit.rows).toEqual([{ action: "POST /stock/movements", id: first.body.id }]);
  });

  it("moves to a project's site, which becomes a place of its own the first time", async () => {
    const send = (body: Record<string, unknown>, email = BUYER) =>
      call("post", "/stock/transfers", email).send({
        fromLocationId: storeId,
        catalogItemId: plywood,
        quantity: "9.5",
        ...body,
      });
    await send({ toSiteOfProjectId: projectId }, SITE).expect(403);
    await send({}).expect(400);
    await send({ toLocationId: storeId }).expect(400);
    await send({ toLocationId: storeId, toSiteOfProjectId: projectId }).expect(400);
    expect((await send({ toSiteOfProjectId: storeId }).expect(404)).body.error.code).toBe("no_project");
    expect((await send({ toSiteOfProjectId: projectId, quantity: "31" }).expect(409)).body.error.code).toBe(
      "not_enough",
    );
    // A refusal leaves no site behind and no half of a transfer.
    expect((await stockOf(plywood)).places).toHaveLength(1);
    const done = await send({ toSiteOfProjectId: projectId, note: "For the wardrobes" }).expect(201);
    expect(done.body.transferId).toMatch(/^[0-9a-f-]{36}$/);
    const now = await stockOf(plywood);
    expect(now.quantity).toBe("30"); // moved, not gained or lost
    expect(now.places.map((p) => [p.locationKind, p.locationName, p.quantity])).toEqual([
      ["store", STORE, "20.5"],
      ["site", PROJECT, "9.5"],
    ]);
    const site = (await call("get", "/stock/locations", BUYER).expect(200)).body.items.find(
      (l: { projectId: string | null }) => l.projectId === projectId,
    ) as { id: string; name: string };
    expect(site.name).toBe(PROJECT);
    // Used at the site: issued from the site's own stock to the work.
    await move({
      kind: "issue",
      quantity: "9",
      projectId,
      siteOfProjectId: projectId,
      locationId: undefined,
    }).expect(201);
    expect(
      (await call("patch", `/stock/locations/${site.id}`, BUYER).send({ name: "Mine" }).expect(400)).body
        .error.code,
    ).toBe("site_has_no_name");
    // What one place holds.
    const atSite = await call("get", `/stock?locationId=${site.id}`, SITE).expect(200);
    expect(atSite.body.items.map((r: Row) => [r.catalogItemId, r.quantity])).toEqual([[plywood, "21"]]);
  });

  it("says what is running low once a level is set", async () => {
    const level = (itemId: string, value: string | null, email = BUYER) =>
      call("put", `/stock/items/${itemId}/reorder-level`, email).send({ level: value });
    await level(plywood, "25", SITE).expect(403);
    await level(plywood, "-1").expect(400);
    await level(storeId, "25").expect(404);
    expect((await level(plywood, "25").expect(200)).body).toEqual({ id: plywood, reorderLevel: "25" });
    await level(hinge, "100").expect(200);
    const mine = async (query: string, email = BUYER): Promise<Row[]> =>
      ((await call("get", `/stock?${query}`, email).expect(200)).body.items as Row[]).filter((r) =>
        [plywood, hinge].includes(r.catalogItemId),
      );
    expect((await mine(`q=${RUN}`)).map((r) => [r.catalogItemId, r.quantity, r.reorderLevel, r.low])).toEqual(
      [
        [plywood, "21", "25", true],
        [hinge, "250", "100", false],
      ],
    );
    expect((await mine("low=true", SITE)).map((r) => r.catalogItemId)).toEqual([plywood]);
    await level(plywood, null).expect(200);
    expect(await mine("low=true")).toEqual([]);
    await call("get", "/stock?low=maybe", BUYER).expect(400);
    await call("get", "/stock", SALES).expect(403);
    // Another workspace has none of it.
    expect(await mine("", UAE_ADMIN).catch(() => "refused")).toBe("refused");
    const theirs = await call("get", `/stock?q=${RUN}`, UAE_ADMIN, "test-interiors").expect(200);
    expect(theirs.body.items).toEqual([]);
    await call("get", `/stock/items/${plywood}`, UAE_ADMIN, "test-interiors").expect(404);
    // An item that has been in stock is not removed: the ledger keeps pointing at it.
    expect((await call("delete", `/catalog/items/${plywood}`, ESTIMATOR).expect(409)).body.error.code).toBe(
      "item_in_use",
    );
    expect((await stockOf(plywood)).quantity).toBe("21");
    // An item that never moved has nothing on hand anywhere.
    const unused = await call("post", "/catalog/items", ESTIMATOR)
      .send({ name: `Edge band ${RUN}`, category: "finish", pricing: "running_length", unit: "rft" })
      .expect(201);
    expect(await stockOf(unused.body.id as string)).toMatchObject({
      quantity: "0",
      places: [],
      movements: [],
    });
    // One that never was in stock can go.
    await call("delete", `/catalog/items/${unused.body.id as string}`, ESTIMATOR).expect(200);
  });
});
