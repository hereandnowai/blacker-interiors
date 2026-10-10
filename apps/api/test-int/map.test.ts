import { TileError, type Tile, type TileCoordinates, type TileProvider } from "@designos/integrations-maps";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TileCache } from "../src/map/tile-cache.js";
import { MAP_TILES, TILE_CACHE } from "../src/tokens.js";
import { PLATFORM, startApp, type Harness } from "./harness.js";

const EXEC = "map-exec@blacker.example";
const DESIGNER = "designer@blacker.example";
const UAE = "admin@test-interiors.example";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/** A tile server that counts what it is asked and can be made to fail. */
const upstream = {
  calls: [] as TileCoordinates[],
  failing: false,
};
const provider: TileProvider = {
  kind: "http",
  attribution: "© Test map",
  maxZoom: 18,
  fetchTile(at): Promise<Tile> {
    upstream.calls.push(at);
    return upstream.failing
      ? Promise.reject(new TileError("down", "upstream"))
      : Promise.resolve({ body: PNG, contentType: "image/png" });
  },
};
const stored = new Map<string, Tile>();
const cache: TileCache = {
  get: (key) => Promise.resolve(stored.get(key) ?? null),
  set: (key, tile) => {
    stored.set(key, tile);
    return Promise.resolve();
  },
};

const call = (h: Harness, path: string, email: string, tenant = "blacker") =>
  h.http().get(`/t/${tenant}${path}`).set("Host", PLATFORM).set(h.as(email));
const tile = (h: Harness, at: string, email = EXEC, tenant = "blacker") =>
  call(h, `/map/tiles/${at}`, email, tenant)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        done(null, Buffer.concat(chunks));
      });
    });
const today = new Date().toISOString().slice(0, 10);

describe("map tiles through the adapter", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startApp({
      env: { MAP_TILES_DAILY_CAP: "5" },
      configure: (b) =>
        b.overrideProvider(MAP_TILES).useValue(provider).overrideProvider(TILE_CACHE).useValue(cache),
    });
    await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
    await h.pool.query("DELETE FROM platform.quota_counters WHERE scope='maps'");
  });

  afterAll(async () => {
    await h.close();
  });

  it("tells the app that maps are on, with the attribution to show", async () => {
    const res = await call(h, "/map/config", EXEC).expect(200);
    expect(res.body).toEqual({
      enabled: true,
      attribution: "© Test map",
      maxZoom: 18,
      center: { latitude: 22.6, longitude: 79, zoom: 5 }, // India
    });
    await call(h, "/map/config", DESIGNER).expect(200); // any member of the workspace
    const uae = await call(h, "/map/config", UAE, "test-interiors").expect(200);
    expect(uae.body.center).toEqual({ latitude: 24.4, longitude: 54.4, zoom: 7 });
    await h.http().get("/t/blacker/map/config").set("Host", PLATFORM).expect(401);
    await call(h, "/map/config", UAE).expect(403); // not a member of this workspace
  });

  it("serves a tile as an image, fetching it once and then from the cache", async () => {
    const first = await tile(h, "15/23656/15123").expect(200);
    expect(first.headers["content-type"]).toBe("image/png");
    expect(first.headers["cache-control"]).toBe("private, max-age=86400");
    expect(Buffer.compare(first.body as Buffer, Buffer.from(PNG))).toBe(0);
    await tile(h, "15/23656/15123").expect(200);
    // Another workspace asking for the same tile is served from the cache too: no second fetch, no quota used.
    await tile(h, "15/23656/15123", UAE, "test-interiors").expect(200);
    expect(upstream.calls).toEqual([{ z: 15, x: 23_656, y: 15_123 }]);
    const used = await h.pool.query(
      "SELECT t.slug, q.used, q.cap FROM platform.quota_counters q JOIN platform.tenants t ON t.id=q.tenant_id WHERE q.scope='maps' AND q.key='tiles' AND q.period=$1",
      [today],
    );
    expect(used.rows).toEqual([{ slug: "blacker", used: "1", cap: "5" }]);
  });

  it("refuses what is not a tile before anything is fetched or counted", async () => {
    const before = upstream.calls.length;
    for (const bad of ["19/0/0", "2/4/0", "2/0/9", "x/0/0", "2/-1/0", "2/1.5/0"]) {
      const res = await call(h, `/map/tiles/${bad}`, EXEC).expect(400);
      expect(res.body.error.code).toBe("validation_failed");
    }
    expect(upstream.calls.length).toBe(before);
  });

  it("stops at the workspace's daily quota, records the 80% mark once, and leaves other workspaces alone", async () => {
    // One tile is already counted; the cap is 5, so 80% is reached at the fourth.
    for (const x of [1, 2, 3, 4]) await tile(h, `10/${String(x)}/1`).expect(200);
    const over = await call(h, "/map/tiles/10/5/1", EXEC).expect(429);
    expect(over.body.error.code).toBe("quota_exceeded");
    await tile(h, "10/1/1").expect(200); // already cached: still served
    await tile(h, "10/5/1", UAE, "test-interiors").expect(200); // the other workspace has its own quota

    // Other allowances (renders, for one) raise the same kind of mark: this test counts the maps' own.
    const audit = await h.pool.query(
      "SELECT t.slug, a.actor_kind, a.entity_id, a.after FROM app.audit_events a JOIN platform.tenants t ON t.id=a.tenant_id WHERE a.action='system.quota.80_percent' AND a.entity_id LIKE 'maps:%'",
    );
    expect(audit.rows).toEqual([
      { slug: "blacker", actor_kind: "system", entity_id: `maps:tiles:${today}`, after: { used: 4, cap: 5 } },
    ]);
    // Whoever looks after the workspace's settings is told, once; the person who happened to load the map is not.
    const told = await h.pool.query(
      "SELECT u.email, n.subject, n.detail FROM app.notifications n JOIN platform.users u ON u.id=n.user_id JOIN platform.tenants t ON t.id=n.tenant_id WHERE n.kind='quota_warning' AND n.subject='maps:tiles' AND t.slug='blacker'",
    );
    expect(told.rows.length).toBeGreaterThan(0);
    expect(told.rows.map((r) => r.email as string)).toContain("admin@blacker.example");
    expect(told.rows.map((r) => r.email as string)).not.toContain(EXEC);
    expect(new Set(told.rows.map((r) => r.email as string)).size).toBe(told.rows.length);
    expect(told.rows[0]).toMatchObject({ subject: "maps:tiles", detail: { used: 4, cap: 5 } });
  });

  it("answers 502 when the tile server fails, without caching the failure", async () => {
    upstream.failing = true;
    const res = await call(h, "/map/tiles/11/7/7", UAE, "test-interiors").expect(502);
    expect(res.body.error.code).toBe("map_unavailable");
    upstream.failing = false;
    await tile(h, "11/7/7", UAE, "test-interiors").expect(200);
  });
});

describe("maps switched off", () => {
  it("says so, and has no tiles: the app then shows the address text only", async () => {
    const h = await startApp();
    try {
      await h.addUser(EXEC, "Asha Exec", "blacker", "sales_executive");
      expect((await call(h, "/map/config", EXEC).expect(200)).body).toEqual({
        enabled: false,
        attribution: "",
        maxZoom: 0,
        center: { latitude: 20, longitude: 0, zoom: 2 },
      });
      const res = await call(h, "/map/tiles/1/0/0", EXEC).expect(404);
      expect(res.body.error.code).toBe("map_off");
    } finally {
      await h.close();
    }
  });
});
