/**
 * Map tiles behind an adapter (PRD 4.5: every external service has an adapter, a mock and a fallback). The API serves
 * tiles to the browser itself: it asks a provider here, caches the answer and meters the workspace's daily quota, so
 * no browser ever talks to the tile server and volume stays inside the tile server's usage policy.
 *
 * Providers: `http` (OpenStreetMap's tile server, or a self-hosted one with the same URL scheme), `mock` (tests and
 * development, no network) and `off` (no map; the app shows the address text only).
 */
export interface TileCoordinates {
  z: number;
  x: number;
  y: number;
}

export interface Tile {
  body: Uint8Array;
  contentType: string;
}

export interface TileProvider {
  readonly kind: "http" | "mock";
  /** Shown on the map, as the data licence requires. */
  readonly attribution: string;
  readonly maxZoom: number;
  fetchTile(at: TileCoordinates): Promise<Tile>;
}

export class TileError extends Error {
  constructor(
    message: string,
    /** `invalid`: the coordinates do not name a tile. `upstream`: the tile server failed or answered with something else. */
    readonly reason: "invalid" | "upstream",
  ) {
    super(message);
  }
}

export const MAX_ZOOM = 19;
/** Tiles are small images; anything larger is not a tile and is refused rather than relayed. */
const MAX_TILE_BYTES = 1_000_000;

/** Whole numbers inside the pyramid: zoom 0 to `maxZoom`, x and y from 0 to 2^zoom - 1. */
export function isTile(at: TileCoordinates, maxZoom = MAX_ZOOM): boolean {
  const { z, x, y } = at;
  if (![z, x, y].every((n) => Number.isInteger(n))) return false;
  if (z < 0 || z > maxZoom) return false;
  const size = 2 ** z;
  return x >= 0 && x < size && y >= 0 && y < size;
}

/** `https://host/{z}/{x}/{y}.png`: http or https, all three placeholders once each, nothing else in braces. */
export function isTileUrlTemplate(template: string): boolean {
  if (!/^https?:\/\/[^\s{}]+/.test(template)) return false;
  const placeholders = template.match(/\{[^}]*\}/g) ?? [];
  return placeholders.length === 3 && ["{z}", "{x}", "{y}"].every((p) => placeholders.includes(p));
}

export interface HttpTileOptions {
  urlTemplate: string;
  attribution: string;
  /** Identifies this installation to the tile server, as its usage policy asks. */
  userAgent: string;
  maxZoom?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export function createHttpTileProvider(options: HttpTileOptions): TileProvider {
  if (!isTileUrlTemplate(options.urlTemplate)) throw new Error("Invalid map tile URL template");
  const doFetch = options.fetch ?? fetch;
  const maxZoom = Math.min(options.maxZoom ?? MAX_ZOOM, MAX_ZOOM);
  return {
    kind: "http",
    attribution: options.attribution,
    maxZoom,
    async fetchTile(at) {
      if (!isTile(at, maxZoom)) throw new TileError("Not a map tile", "invalid");
      // The coordinates are whole numbers, so nothing a caller sends can change the host or the path shape.
      const url = options.urlTemplate
        .replace("{z}", String(at.z))
        .replace("{x}", String(at.x))
        .replace("{y}", String(at.y));
      let response: Response;
      try {
        response = await doFetch(url, {
          headers: { "User-Agent": options.userAgent, Accept: "image/png,image/*" },
          redirect: "error",
          signal: AbortSignal.timeout(options.timeoutMs ?? 8_000),
        });
      } catch (err) {
        throw new TileError(`Tile server unreachable: ${(err as Error).message}`, "upstream");
      }
      const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
      if (!response.ok || !contentType.startsWith("image/")) {
        throw new TileError(`Tile server answered ${String(response.status)} ${contentType}`, "upstream");
      }
      const body = new Uint8Array(await response.arrayBuffer());
      if (body.byteLength === 0 || body.byteLength > MAX_TILE_BYTES) {
        throw new TileError("Tile server sent an empty or oversized tile", "upstream");
      }
      return { body, contentType };
    },
  };
}

/** A 1x1 transparent PNG. */
const BLANK_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

/** No network: every tile is a blank image. `calls` lets a test see what was asked for. */
export function createMockTileProvider(): TileProvider & { calls: TileCoordinates[] } {
  const calls: TileCoordinates[] = [];
  return {
    kind: "mock",
    attribution: "Mock map tiles",
    maxZoom: MAX_ZOOM,
    calls,
    fetchTile(at) {
      if (!isTile(at)) return Promise.reject(new TileError("Not a map tile", "invalid"));
      calls.push(at);
      return Promise.resolve({ body: BLANK_PNG, contentType: "image/png" });
    },
  };
}

export interface MapTilesConfig {
  provider: "off" | "mock" | "http";
  urlTemplate?: string | undefined;
  attribution: string;
  userAgent: string;
}

/** The provider the configuration asks for; `null` means maps are off and the app shows address text only. */
export function createTileProvider(config: MapTilesConfig): TileProvider | null {
  if (config.provider === "off") return null;
  if (config.provider === "mock") return createMockTileProvider();
  if (!config.urlTemplate) throw new Error("MAP_TILES_URL is required when MAP_TILES_PROVIDER is http");
  return createHttpTileProvider({
    urlTemplate: config.urlTemplate,
    attribution: config.attribution,
    userAgent: config.userAgent,
  });
}
