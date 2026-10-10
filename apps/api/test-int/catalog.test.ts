import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLATFORM, startApp, type Harness } from "./harness.js";

let h: Harness;
const ESTIMATOR = "cat-estimator@test-interiors.example";
const EXEC = "cat-exec@test-interiors.example";
const SUPERVISOR = "cat-supervisor@test-interiors.example";
const BLACKER_ADMIN = "admin@blacker.example";

interface Item {
  id: string;
  name: string;
}
interface Price {
  item: { id: string; name: string };
  sellMinor: number | null;
  costMinor: number | null;
}

// Test Interiors is used so that Blacker, which other suites share, keeps its own catalogue.
const call = (
  method: "get" | "post" | "patch" | "put" | "delete",
  path: string,
  email: string,
  tenant = "test-interiors",
) => h.http()[method](`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const names = async (query = "", email = EXEC, tenant = "test-interiors"): Promise<string[]> =>
  ((await call("get", `/catalog/items${query}`, email, tenant).expect(200)).body.items as Item[]).map(
    (i) => i.name,
  );
const wardrobe = {
  name: "Cat Wardrobe",
  category: "module",
  pricing: "area",
  unit: "sqm",
  code: "CAT-WR",
  tags: ["Wood"],
};
let wardrobeId = "";
let loftId = "";
let listId = "";

beforeAll(async () => {
  h = await startApp();
  await h.addUser(ESTIMATOR, "Esha Estimator", "test-interiors", "estimator");
  await h.addUser(EXEC, "Asha Exec", "test-interiors", "sales_executive");
  await h.addUser(SUPERVISOR, "Sam Supervisor", "test-interiors", "site_supervisor");
});

afterAll(async () => {
  await h.close();
});

describe("catalogue items", () => {
  it("lets the estimator add items; sales reads them; a site supervisor and visitors do not", async () => {
    const forbidden = await call("post", "/catalog/items", EXEC).send(wardrobe).expect(403);
    expect(forbidden.body.error.details).toEqual({ missing: ["catalog.manage"] });
    await call("get", "/catalog/items", SUPERVISOR).expect(403);
    await h.http().get("/t/test-interiors/catalog/items").set("Host", PLATFORM).expect(401);

    const made = await call("post", "/catalog/items", ESTIMATOR).send(wardrobe).expect(201);
    expect(made.body).toMatchObject({
      ...wardrobe,
      tags: ["wood"],
      measure: null,
      formula: null,
      active: true,
    });
    wardrobeId = made.body.id as string;
    const more: [string, Record<string, unknown>][] = [
      ["Cat Loft", {}],
      ["Cat False ceiling", { category: "service" }],
      ["Cat Old hinge", { category: "hardware", pricing: "unit", unit: "no", active: false }],
    ];
    for (const [name, over] of more) {
      const res = await call("post", "/catalog/items", ESTIMATOR)
        .send({ name, category: "module", pricing: "area", unit: "sqm", ...over })
        .expect(201);
      if (name === "Cat Loft") loftId = res.body.id as string;
    }
    const dup = await call("post", "/catalog/items", ESTIMATOR)
      .send({ ...wardrobe, name: "Copy", code: "cat-wr" })
      .expect(409);
    expect(dup.body.error.code).toBe("code_taken");

    expect(await names("?q=cat")).toEqual(["Cat False ceiling", "Cat Loft", "Cat Wardrobe"]);
    expect(await names("?q=cat&show=all")).toEqual([
      "Cat False ceiling",
      "Cat Loft",
      "Cat Old hinge",
      "Cat Wardrobe",
    ]);
    expect(await names("?q=cat&category=service")).toEqual(["Cat False ceiling"]);
    expect(await names("?q=cat%20ward")).toEqual(["Cat Wardrobe"]);
    expect(await names("?q=cat-wr")).toEqual(["Cat Wardrobe"]);
    expect((await call("get", `/catalog/items/${wardrobeId}`, EXEC).expect(200)).body.name).toBe(
      "Cat Wardrobe",
    );
    // Another workspace sees none of it, by list or by id.
    expect(await names("?q=cat&show=all", BLACKER_ADMIN, "blacker")).toEqual([]);
    await call("get", `/catalog/items/${wardrobeId}`, BLACKER_ADMIN, "blacker").expect(404);

    const first = await call("get", "/catalog/items?q=cat&limit=2", EXEC).expect(200);
    expect((first.body.items as Item[]).map((i) => i.name)).toEqual(["Cat False ceiling", "Cat Loft"]);
    const next = await call(
      "get",
      `/catalog/items?q=cat&limit=2&cursor=${String(first.body.nextCursor)}`,
      EXEC,
    ).expect(200);
    expect((next.body.items as Item[]).map((i) => i.name)).toEqual(["Cat Wardrobe"]);
    expect(next.body.nextCursor).toBeNull();
    expect((await call("get", "/catalog/items?cursor=nonsense", EXEC).expect(400)).body.error.code).toBe(
      "invalid_cursor",
    );
  });

  it("validates what is typed and what a change would leave behind, and audits changes", async () => {
    const bad = async (body: object): Promise<void> => {
      const res = await call("post", "/catalog/items", ESTIMATOR).send(body).expect(400);
      expect(res.body.error.code).toBe("validation_failed");
    };
    await bad({ ...wardrobe, code: "X1", unit: "no" }); // a count unit on an area item
    await bad({ name: "F", category: "module", pricing: "formula", unit: "no" }); // no formula
    await bad({ ...wardrobe, code: "X2", category: "furniture" });
    await bad({ ...wardrobe, code: "X3", sellMinor: 5 }); // a price is not part of an item

    const patch = (body: object, email = ESTIMATOR) =>
      call("patch", `/catalog/items/${wardrobeId}`, email).send(body);
    await patch({ name: "x" }, EXEC).expect(403);
    const changed = await patch({
      name: "Cat Wardrobe (sliding)",
      description: "Two doors",
      measure: "W*H",
    }).expect(200);
    expect(changed.body).toMatchObject({
      name: "Cat Wardrobe (sliding)",
      measure: "W*H",
      tags: ["wood"],
      code: "CAT-WR",
    });
    const mismatch = await patch({ unit: "no" }).expect(400);
    expect(mismatch.body.error).toMatchObject({ code: "validation_failed", details: { field: "unit" } });
    expect((await patch({}).expect(400)).body.error.code).toBe("validation_failed");
    await call("patch", `/catalog/items/${wardrobeId}`, BLACKER_ADMIN, "blacker")
      .send({ name: "x" })
      .expect(404);
    await call("patch", "/catalog/items/not-an-id", ESTIMATOR).send({ name: "x" }).expect(400);

    const audit = await h.pool.query(
      "SELECT action, after->>'name' AS name FROM app.audit_events WHERE entity_type='catalog_item' AND entity_id=$1 ORDER BY created_at",
      [wardrobeId],
    );
    expect(audit.rows).toEqual([
      { action: "POST /catalog/items", name: "Cat Wardrobe" },
      { action: "PATCH /catalog/items/:id", name: "Cat Wardrobe (sliding)" },
    ]);
  });
});

describe("price lists and rates", () => {
  it("says how an item is built and how large it usually is, for the 3D view", async () => {
    // Nothing is said until someone says it.
    const before = await call("get", `/catalog/items/${wardrobeId}`, EXEC).expect(200);
    expect(before.body).toMatchObject({
      shapeKind: null,
      usualWidthMm: null,
      usualDepthMm: null,
      usualHeightMm: null,
    });
    const patch = (body: object) => call("patch", `/catalog/items/${wardrobeId}`, ESTIMATOR).send(body);
    const shaped = await patch({
      shapeKind: "wardrobe",
      usualWidthMm: "2133.6",
      usualDepthMm: "600",
      usualHeightMm: "2100.000",
    }).expect(200);
    // Millimetres as they were typed, without zeros at the end.
    expect(shaped.body).toMatchObject({
      shapeKind: "wardrobe",
      usualWidthMm: "2133.6",
      usualDepthMm: "600",
      usualHeightMm: "2100",
    });
    // A change that says nothing of them leaves them; an empty one clears it.
    expect((await patch({ description: "Three doors" }).expect(200)).body.usualDepthMm).toBe("600");
    expect((await patch({ usualHeightMm: "" }).expect(200)).body).toMatchObject({
      usualHeightMm: null,
      usualDepthMm: "600",
    });
    for (const wrong of [{ shapeKind: "spaceship" }, { usualWidthMm: "0" }, { usualWidthMm: "2 ft" }])
      expect((await patch(wrong).expect(400)).body.error.code).toBe("validation_failed");
    const made = await call("post", "/catalog/items", ESTIMATOR)
      .send({
        name: "Cat base unit",
        category: "module",
        pricing: "unit",
        unit: "no",
        shapeKind: "base_unit",
      })
      .expect(201);
    expect(made.body).toMatchObject({ shapeKind: "base_unit", usualWidthMm: null });
    await call("delete", `/catalog/items/${made.body.id as string}`, ESTIMATOR).expect(200);
  });

  it("keeps price lists with a period; only the estimator changes them", async () => {
    const body = { name: "Cat rate card 2026", currency: "AED", validFrom: "2026-01-01" };
    await call("post", "/catalog/price-lists", EXEC).send(body).expect(403);
    const made = await call("post", "/catalog/price-lists", ESTIMATOR).send(body).expect(201);
    expect(made.body).toMatchObject({ ...body, validTo: null, region: null, active: true, items: 0 });
    listId = made.body.id as string;
    expect(
      (await call("post", "/catalog/price-lists", ESTIMATOR).send(body).expect(409)).body.error.code,
    ).toBe("name_taken");
    const bad = async (over: object, code = "validation_failed"): Promise<void> => {
      const res = await call("post", "/catalog/price-lists", ESTIMATOR)
        .send({ ...body, name: "Other", ...over })
        .expect(400);
      expect(res.body.error.code).toBe(code);
    };
    await bad({ currency: "ZZZ" });
    await bad({ validFrom: "2026-06-01", validTo: "2026-05-01" });
    await bad({ validFrom: "June" });

    const patch = (b: object) => call("patch", `/catalog/price-lists/${listId}`, ESTIMATOR).send(b);
    expect((await patch({ validTo: "2026-12-31", region: "Dubai" }).expect(200)).body).toMatchObject({
      validTo: "2026-12-31",
      region: "Dubai",
    });
    expect((await patch({ validFrom: "2027-01-01" }).expect(400)).body.error.details).toEqual({
      field: "validTo",
    });
    expect((await patch({ currency: "INR" }).expect(400)).body.error.code).toBe("validation_failed");
    expect((await patch({ validTo: null }).expect(200)).body.validTo).toBeNull();
    const lists = await call("get", "/catalog/price-lists", EXEC).expect(200);
    expect((lists.body.items as { name: string }[]).map((l) => l.name)).toContain("Cat rate card 2026");
    await call("get", "/catalog/price-lists", SUPERVISOR).expect(403);
  });

  it("prices items, hides cost from those who only read, and gives the rate of a day", async () => {
    const put = (itemId: string, body: object, email = ESTIMATOR) =>
      call("put", `/catalog/price-lists/${listId}/prices/${itemId}`, email).send(body);
    await put(wardrobeId, { sellMinor: 71042 }, EXEC).expect(403);
    expect((await put(wardrobeId, { sellMinor: 71042, costMinor: 50000 }).expect(200)).body).toEqual({
      id: listId,
      itemId: wardrobeId,
      sellMinor: 71042,
    });
    await put(loftId, { sellMinor: 44993 }).expect(200);
    await put(wardrobeId, { sellMinor: -1 }).expect(400);
    await put(wardrobeId, { sellMinor: 710.42 }).expect(400);
    await put("11111111-1111-4111-8111-111111111111", { sellMinor: 1 }).expect(404);

    const prices = async (
      email: string,
    ): Promise<{ showsCost: boolean; rows: (string | number | null)[][] }> => {
      const res = await call("get", `/catalog/price-lists/${listId}/prices`, email).expect(200);
      const mine = (res.body.items as Price[]).filter((p) => p.item.name.startsWith("Cat "));
      return {
        showsCost: res.body.showsCost as boolean,
        rows: mine.map((p) => [p.item.name, p.sellMinor, p.costMinor]),
      };
    };
    expect(await prices(ESTIMATOR)).toEqual({
      showsCost: true,
      rows: [
        ["Cat False ceiling", null, null],
        ["Cat Loft", 44993, null],
        ["Cat Wardrobe (sliding)", 71042, 50000],
      ],
    });
    // Sales sees what to charge, never what it costs.
    expect(await prices(EXEC)).toEqual({
      showsCost: false,
      rows: [
        ["Cat False ceiling", null, null],
        ["Cat Loft", 44993, null],
        ["Cat Wardrobe (sliding)", 71042, null],
      ],
    });
    await call("get", `/catalog/price-lists/${listId}/prices`, BLACKER_ADMIN, "blacker").expect(404);

    const rate = async (query: string, email = EXEC) =>
      (await call("get", `/catalog/rates?${query}`, email).expect(200)).body as {
        currency: string;
        items: { itemId: string; sellMinor: number; costMinor: number | null; priceListName: string }[];
      };
    const onDay = await rate(`on=2026-03-15&itemId=${wardrobeId}`);
    expect(onDay).toMatchObject({ currency: "AED", on: "2026-03-15" }); // the workspace's own currency
    expect(onDay.items).toEqual([
      {
        itemId: wardrobeId,
        priceListId: listId,
        priceListName: "Cat rate card 2026",
        sellMinor: 71042,
        costMinor: null,
      },
    ]);
    expect((await rate(`on=2026-03-15&itemId=${wardrobeId}`, ESTIMATOR)).items[0]?.costMinor).toBe(50000);
    expect((await rate(`on=2025-12-31&itemId=${wardrobeId}`)).items).toEqual([]);
    expect((await rate(`on=2026-03-15&itemId=${wardrobeId}&currency=INR`)).items).toEqual([]);
    expect((await rate("on=2026-03-15")).items.map((r) => r.sellMinor).sort()).toEqual([44993, 71042]);
    await call("get", "/catalog/rates?on=15-03-2026", EXEC).expect(400);
    await call("get", "/catalog/rates", EXEC).expect(400);

    await call("delete", `/catalog/price-lists/${listId}/prices/${loftId}`, EXEC).expect(403);
    await call("delete", `/catalog/price-lists/${listId}/prices/${loftId}`, ESTIMATOR).expect(200);
    await call("delete", `/catalog/price-lists/${listId}/prices/${loftId}`, ESTIMATOR).expect(404);
  });

  it("removes items and lists for good, the estimator only", async () => {
    await call("delete", `/catalog/items/${loftId}`, EXEC).expect(403);
    await call("delete", `/catalog/items/${loftId}`, BLACKER_ADMIN, "blacker").expect(404);
    expect((await call("delete", `/catalog/items/${loftId}`, ESTIMATOR).expect(200)).body).toEqual({
      id: loftId,
    });
    await call("delete", `/catalog/items/${loftId}`, ESTIMATOR).expect(404);
    await call("delete", `/catalog/price-lists/${listId}`, EXEC).expect(403);
    await call("delete", `/catalog/price-lists/${listId}`, ESTIMATOR).expect(200);
    await call("delete", `/catalog/price-lists/${listId}`, ESTIMATOR).expect(404);
    // The item outlives the list that priced it.
    expect((await call("get", `/catalog/items/${wardrobeId}`, EXEC).expect(200)).body.name).toBe(
      "Cat Wardrobe (sliding)",
    );
    const audit = await h.pool.query(
      "SELECT DISTINCT action FROM app.audit_events WHERE entity_type IN ('price_list','price') AND actor_user_id=$1 ORDER BY action",
      [h.userId(ESTIMATOR)],
    );
    expect(audit.rows.map((r) => r.action as string)).toEqual([
      "DELETE /catalog/price-lists/:id",
      "DELETE /catalog/price-lists/:id/prices/:itemId",
      "PATCH /catalog/price-lists/:id",
      "POST /catalog/price-lists",
      "PUT /catalog/price-lists/:id/prices/:itemId",
    ]);
  });
});
