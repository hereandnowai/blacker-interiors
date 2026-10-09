import { describe, expect, it } from "vitest";
import {
  createHttpTileProvider,
  createMockTileProvider,
  createTileProvider,
  isTile,
  isTileUrlTemplate,
  TileError,
} from "../src/index.js";

const TEMPLATE = "https://tiles.example.test/{z}/{x}/{y}.png";
const png = (bytes = 4): Response =>
  new Response(new Uint8Array(bytes).fill(7), { status: 200, headers: { "content-type": "image/png" } });
const reason = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return "resolved";
  } catch (err) {
    return err instanceof TileError ? err.reason : `other: ${String(err)}`;
  }
};

describe("isTile", () => {
  it("accepts tiles inside the pyramid and nothing else", () => {
    expect(isTile({ z: 0, x: 0, y: 0 })).toBe(true);
    expect(isTile({ z: 15, x: 23_656, y: 15_123 })).toBe(true);
    expect(isTile({ z: 19, x: 2 ** 19 - 1, y: 2 ** 19 - 1 })).toBe(true);
    for (const bad of [
      { z: 20, x: 0, y: 0 },
      { z: -1, x: 0, y: 0 },
      { z: 2, x: 4, y: 0 },
      { z: 2, x: 0, y: -1 },
      { z: 2.5, x: 0, y: 0 },
      { z: 2, x: Number.NaN, y: 0 },
    ])
      expect(isTile(bad)).toBe(false);
    expect(isTile({ z: 15, x: 0, y: 0 }, 14)).toBe(false);
  });
});

describe("isTileUrlTemplate", () => {
  it("wants http(s) and exactly the three placeholders", () => {
    expect(isTileUrlTemplate(TEMPLATE)).toBe(true);
    expect(isTileUrlTemplate("http://tiles:8080/styles/basic/{z}/{x}/{y}.png")).toBe(true);
    for (const bad of [
      "ftp://tiles.example.test/{z}/{x}/{y}.png",
      "https://tiles.example.test/{z}/{x}.png",
      "https://tiles.example.test/{z}/{x}/{y}/{s}.png",
      "https://tiles.example.test/{z}/{z}/{y}.png",
      "/{z}/{x}/{y}.png",
      "",
    ])
      expect(isTileUrlTemplate(bad)).toBe(false);
  });
});

describe("http provider", () => {
  it("asks the tile server for exactly that tile, saying who is asking", async () => {
    const seen: { url: string; agent: string | null }[] = [];
    const provider = createHttpTileProvider({
      urlTemplate: TEMPLATE,
      attribution: "© Example",
      userAgent: "DesignOS test",
      fetch: (input, init) => {
        seen.push({
          url: typeof input === "string" ? input : "not a string",
          agent: new Headers(init?.headers).get("user-agent"),
        });
        return Promise.resolve(png());
      },
    });
    const tile = await provider.fetchTile({ z: 12, x: 2_957, y: 1_890 });
    expect(seen).toEqual([{ url: "https://tiles.example.test/12/2957/1890.png", agent: "DesignOS test" }]);
    expect(tile.contentType).toBe("image/png");
    expect(tile.body.byteLength).toBe(4);
    expect([provider.kind, provider.attribution, provider.maxZoom]).toEqual(["http", "© Example", 19]);
  });

  it("refuses coordinates that are not a tile without calling the server", async () => {
    let called = 0;
    const provider = createHttpTileProvider({
      urlTemplate: TEMPLATE,
      attribution: "a",
      userAgent: "u",
      maxZoom: 16,
      fetch: () => {
        called += 1;
        return Promise.resolve(png());
      },
    });
    expect(await reason(provider.fetchTile({ z: 3, x: 9, y: 0 }))).toBe("invalid");
    expect(await reason(provider.fetchTile({ z: 17, x: 0, y: 0 }))).toBe("invalid");
    expect(called).toBe(0);
  });

  it("treats errors, non-images, empty and oversized answers as an upstream failure", async () => {
    const withAnswer = (answer: () => Promise<Response>) =>
      createHttpTileProvider({ urlTemplate: TEMPLATE, attribution: "a", userAgent: "u", fetch: answer });
    const at = { z: 1, x: 0, y: 0 };
    const cases: (() => Promise<Response>)[] = [
      () => Promise.resolve(new Response("nope", { status: 503 })),
      () =>
        Promise.resolve(new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })),
      () => Promise.resolve(png(0)),
      () => Promise.resolve(png(1_000_001)),
      () => Promise.reject(new Error("socket hang up")),
    ];
    for (const answer of cases) expect(await reason(withAnswer(answer).fetchTile(at))).toBe("upstream");
  });

  it("is not created from a bad template", () => {
    expect(() =>
      createHttpTileProvider({ urlTemplate: "https://x.test/{z}.png", attribution: "a", userAgent: "u" }),
    ).toThrow(/template/);
  });
});

describe("mock provider and configuration", () => {
  it("serves a blank image without any network and records what was asked", async () => {
    const mock = createMockTileProvider();
    const tile = await mock.fetchTile({ z: 2, x: 1, y: 1 });
    expect(tile.contentType).toBe("image/png");
    expect([...tile.body.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]); // PNG signature
    expect(mock.calls).toEqual([{ z: 2, x: 1, y: 1 }]);
    expect(await reason(mock.fetchTile({ z: 2, x: 9, y: 1 }))).toBe("invalid");
  });

  it("builds the provider the configuration asks for, or none", () => {
    const base = { attribution: "© Example", userAgent: "u" };
    expect(createTileProvider({ ...base, provider: "off" })).toBeNull();
    expect(createTileProvider({ ...base, provider: "mock" })?.kind).toBe("mock");
    const http = createTileProvider({ ...base, provider: "http", urlTemplate: TEMPLATE });
    expect([http?.kind, http?.attribution]).toEqual(["http", "© Example"]);
    expect(() => createTileProvider({ ...base, provider: "http" })).toThrow(/MAP_TILES_URL/);
  });
});
