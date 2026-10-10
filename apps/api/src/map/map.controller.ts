import {
  BadGatewayException,
  BadRequestException,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Env } from "@designos/config";
import { consumeQuota, notifyQuotaWarning } from "@designos/db";
import { isTile, TileError, type Tile, type TileProvider } from "@designos/integrations-maps";
import type { Response } from "express";
import { z } from "zod";
import { TenantMember } from "../auth/access.js";
import { ApiZodResponse } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { ENV, MAP_TILES, TILE_CACHE } from "../tokens.js";
import type { TileCache } from "./tile-cache.js";

const coordinate = new ZodValidationPipe(z.coerce.number().int().min(0).max(1_048_575));
const mapConfig = z.object({
  /** False when maps are switched off: the app then shows the address text only. */
  enabled: z.boolean(),
  attribution: z.string(),
  maxZoom: z.number().int(),
  /** Where a map opens when nothing has been marked yet: the workspace's country, seen from far enough to find a city. */
  center: z.object({ latitude: z.number(), longitude: z.number(), zoom: z.number().int() }),
});

/** Rough middle of each launch market; anywhere else starts from the whole world. */
const REGION_VIEW: Record<string, z.infer<typeof mapConfig>["center"]> = {
  IN: { latitude: 22.6, longitude: 79, zoom: 5 },
  AE: { latitude: 24.4, longitude: 54.4, zoom: 7 },
};
const WORLD_VIEW = { latitude: 20, longitude: 0, zoom: 2 };

/**
 * Map tiles for the app's own maps (PRD 4.5 Maps: Leaflet with OpenStreetMap, address text as the fallback). The
 * browser never calls the tile server: this endpoint asks the configured provider, keeps what it got for a week, and
 * counts every tile actually fetched against the workspace's daily quota. Over the quota, or with maps off, the app
 * falls back to the address text.
 */
@ApiTags("map")
@Controller("map")
export class MapController {
  private readonly log = new Logger(MapController.name);

  constructor(
    @Inject(MAP_TILES) private readonly tiles: TileProvider | null,
    @Inject(TILE_CACHE) private readonly cache: TileCache,
    @Inject(ENV) private readonly env: Env,
    @Inject(TenantDb) private readonly tdb: TenantDb,
  ) {}

  @TenantMember()
  @Get("config")
  @ApiZodResponse(200, mapConfig)
  async config(): Promise<z.infer<typeof mapConfig>> {
    if (!this.tiles) return { enabled: false, attribution: "", maxZoom: 0, center: WORLD_VIEW };
    const id = requestContext.requireTenant().id;
    const tenant = await this.tdb.run((tx) =>
      tx.tenants.findUnique({ where: { id }, select: { region: true } }),
    );
    return {
      enabled: true,
      attribution: this.tiles.attribution,
      maxZoom: this.tiles.maxZoom,
      center: REGION_VIEW[tenant?.region.trim() ?? ""] ?? WORLD_VIEW,
    };
  }

  @TenantMember()
  @Get("tiles/:z/:x/:y")
  @ApiProduces("image/png")
  @ApiResponse({ status: 200, description: "The tile image" })
  async tile(
    @Param("z", coordinate) z: number,
    @Param("x", coordinate) x: number,
    @Param("y", coordinate) y: number,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const provider = this.tiles;
    if (!provider) throw new NotFoundException({ code: "map_off", message: "Maps are switched off" });
    const at = { z, x, y };
    if (!isTile(at, provider.maxZoom)) {
      throw new BadRequestException({ code: "validation_failed", message: "Not a map tile" });
    }
    const key = `${provider.kind}:${String(z)}/${String(x)}/${String(y)}`;
    const tile = (await this.cache.get(key)) ?? (await this.fetch(provider, at, key));
    // Set only on success so that error responses keep the JSON content type of the common error shape.
    res.setHeader("Content-Type", tile.contentType);
    res.setHeader("Cache-Control", "private, max-age=86400");
    return new StreamableFile(tile.body);
  }

  /** A tile that is not cached costs one unit of the workspace's daily quota, whether or not the server answers. */
  private async fetch(
    provider: TileProvider,
    at: { z: number; x: number; y: number },
    key: string,
  ): Promise<Tile> {
    const tenantId = requestContext.requireTenant().id;
    const period = new Date().toISOString().slice(0, 10);
    const quota = await this.tdb.run(async (tx) => {
      const result = await consumeQuota(tx, {
        tenantId,
        scope: "maps",
        key: "tiles",
        period,
        cap: this.env.MAP_TILES_DAILY_CAP,
      });
      if (result.crossed80) {
        await tx.audit_events.create({
          data: {
            tenant_id: tenantId,
            actor_kind: "system",
            action: "system.quota.80_percent",
            entity_type: "quota",
            entity_id: `maps:tiles:${period}`,
            after: { used: result.used, cap: result.cap },
          },
        });
        await notifyQuotaWarning(tx, { scope: "maps", key: "tiles", used: result.used, cap: result.cap });
      }
      return result;
    });
    if (quota.crossed80) {
      this.log.warn({ tenantId, used: quota.used, cap: quota.cap }, "map tile quota at 80% for today");
    }
    if (!quota.allowed) {
      throw new HttpException(
        { code: "quota_exceeded", message: "Today's map quota for this workspace is used up" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    try {
      const tile = await provider.fetchTile(at);
      await this.cache.set(key, tile);
      return tile;
    } catch (err) {
      if (err instanceof TileError && err.reason === "invalid") {
        throw new BadRequestException({ code: "validation_failed", message: "Not a map tile" });
      }
      this.log.warn({ err: (err as Error).message }, "map tile provider failed");
      throw new BadGatewayException({
        code: "map_unavailable",
        message: "The map is not available right now",
      });
    }
  }
}
