import { Global, Module } from "@nestjs/common";
import { loadEnv, type Env } from "@designos/config";
import { createDb, type Db } from "@designos/db";
import { Redis } from "ioredis";
import { NullPrincipalResolver } from "./auth/access.js";
import { TenantDb } from "./tenancy/tenant-db.service.js";
import { TenantResolver } from "./tenancy/tenant-resolver.js";
import { DB, ENV, PRINCIPAL_RESOLVER, VALKEY } from "./tokens.js";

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
    { provide: PRINCIPAL_RESOLVER, useClass: NullPrincipalResolver },
    TenantDb,
  ],
  exports: [ENV, DB, VALKEY, TenantResolver, PRINCIPAL_RESOLVER, TenantDb],
})
export class CoreModule {}
