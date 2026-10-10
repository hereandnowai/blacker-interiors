import { Global, Module } from "@nestjs/common";
import { loadAllowlist, loadEnv, repoAllowlistPath, type Allowlist, type Env } from "@designos/config";
import { createDb, type Db } from "@designos/db";
import { createTileProvider, type TileProvider } from "@designos/integrations-maps";
import { Redis } from "ioredis";
import { createAccessTokenVerifier, createRemoteKeys } from "@designos/auth";
import { KeycloakPrincipalResolver } from "./auth/keycloak-principal.resolver.js";
import { AiJobs } from "./ai/ai-jobs.service.js";
import { PrintedDocuments } from "./common/printed-documents.js";
import { TenantDb } from "./tenancy/tenant-db.service.js";
import { TenantResolver } from "./tenancy/tenant-resolver.js";
import { createMetrics, initTracing, type Metrics, type Tracing } from "@designos/observability";
import { createBullJobQueue, type JobQueue } from "./imports/job-queue.js";
import { createValkeyTileCache, type TileCache } from "./map/tile-cache.js";
import { createValkeyRateLimiter, type RateLimiter } from "./public/rate-limiter.js";
import { createS3Store, type ObjectStore } from "@designos/integrations-storage";
import {
  AI_ALLOWLIST,
  DB,
  ENV,
  JOB_QUEUE,
  MAP_TILES,
  METRICS,
  PRINCIPAL_RESOLVER,
  RATE_LIMITER,
  STORAGE,
  TILE_CACHE,
  TRACING,
  VALKEY,
} from "./tokens.js";

@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: (): Env => loadEnv(process.env) },
    {
      provide: DB,
      inject: [ENV],
      useFactory: (env: Env): Db =>
        createDb({ appUrl: env.DATABASE_URL_APP, platformUrl: env.DATABASE_URL_PLATFORM }),
    },
    {
      provide: VALKEY,
      inject: [ENV],
      useFactory: (env: Env): Redis =>
        new Redis(env.VALKEY_URL, { lazyConnect: true, maxRetriesPerRequest: 2, enableOfflineQueue: true }),
    },
    {
      provide: TenantResolver,
      inject: [DB, ENV, VALKEY],
      useFactory: (db: Db, env: Env, valkey: Redis): TenantResolver =>
        new TenantResolver(
          db,
          {
            platform: env.hosts.platform,
            staging: env.hosts.staging,
            auth: env.hosts.auth,
            customerFallback: env.hosts.customerFallback,
            extraPlatformHosts: env.EXTRA_PLATFORM_HOSTS,
          },
          valkey,
          env.TENANT_CACHE_TTL_SECONDS,
        ),
    },
    {
      provide: PRINCIPAL_RESOLVER,
      inject: [ENV, DB],
      useFactory: (env: Env, db: Db): KeycloakPrincipalResolver =>
        new KeycloakPrincipalResolver(
          createAccessTokenVerifier({
            issuer: env.keycloak.issuer,
            audience: env.keycloak.audience,
            keys: createRemoteKeys(env.keycloak.jwksUri),
            allowedAuthorizedParties: env.keycloak.allowedAuthorizedParties,
          }),
          db,
        ),
    },
    {
      provide: METRICS,
      useFactory: (): Metrics =>
        createMetrics({ prefix: "designos_api_", ignorePaths: ["/healthz", "/readyz", "/metrics"] }),
    },
    {
      provide: TRACING,
      inject: [ENV],
      useFactory: (env: Env): Tracing =>
        initTracing({ serviceName: "designos-api", endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT }),
    },
    {
      provide: MAP_TILES,
      inject: [ENV],
      useFactory: (env: Env): TileProvider | null =>
        createTileProvider({
          provider: env.MAP_TILES_PROVIDER,
          urlTemplate: env.MAP_TILES_URL,
          attribution: env.MAP_TILES_ATTRIBUTION,
          // Tile servers ask to be told who is calling; the platform's own address says so without a fixed hostname.
          userAgent: `DesignOS (+https://${env.hosts.platform})`,
        }),
    },
    {
      provide: TILE_CACHE,
      inject: [VALKEY],
      useFactory: (valkey: Redis): TileCache => createValkeyTileCache(valkey),
    },
    {
      provide: RATE_LIMITER,
      inject: [VALKEY],
      useFactory: (valkey: Redis): RateLimiter => createValkeyRateLimiter(valkey),
    },
    {
      provide: JOB_QUEUE,
      inject: [ENV],
      // BullMQ wants its own connection, one that never gives up on a command.
      useFactory: (env: Env): JobQueue =>
        createBullJobQueue(() => new Redis(env.VALKEY_URL, { maxRetriesPerRequest: null })),
    },
    {
      provide: STORAGE,
      inject: [ENV],
      useFactory: (env: Env): ObjectStore =>
        createS3Store({
          endpoint: env.S3_ENDPOINT,
          bucket: env.S3_BUCKET,
          accessKeyId: env.S3_ACCESS_KEY_ID,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY,
          region: env.S3_REGION,
        }),
    },
    // Read once at start-up; the API calls no model and never changes the file (Rule 3).
    { provide: AI_ALLOWLIST, useFactory: (): Allowlist => loadAllowlist(repoAllowlistPath()) },
    TenantDb,
    PrintedDocuments,
    AiJobs,
  ],
  exports: [
    ENV,
    DB,
    VALKEY,
    TenantResolver,
    PRINCIPAL_RESOLVER,
    TenantDb,
    PrintedDocuments,
    AiJobs,
    AI_ALLOWLIST,
    METRICS,
    TRACING,
    MAP_TILES,
    TILE_CACHE,
    RATE_LIMITER,
    JOB_QUEUE,
    STORAGE,
  ],
})
export class CoreModule {}
