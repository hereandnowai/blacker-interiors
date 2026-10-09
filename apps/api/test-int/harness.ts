import "reflect-metadata";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test, type TestingModuleBuilder } from "@nestjs/testing";
import { seed } from "@designos/db";
import pg from "pg";
import request from "supertest";
import type { PrincipalResolver } from "../src/auth/access.js";
import { configureApp } from "../src/bootstrap.js";
import { PRINCIPAL_RESOLVER } from "../src/tokens.js";
import { urls } from "./env.js";

export const PLATFORM = "designos.example.test";

export interface Harness {
  /** supertest agent factory; every request must set the Host header (use `PLATFORM`). */
  http: () => ReturnType<typeof request>;
  /** The running application, for reaching a provider directly (for example to do what the worker would do). */
  app: NestExpressApplication;
  /** Platform-role pool for arranging and inspecting data around the API. */
  pool: pg.Pool;
  /** Header that signs a request in as a seeded or added user. */
  as: (email: string) => Record<string, string>;
  userId: (email: string) => string;
  /** Adds an active user with a system role in a seeded tenant. */
  addUser: (email: string, name: string, tenantSlug: string, roleKey: string) => Promise<string>;
  close: () => Promise<void>;
}

/**
 * Boots the real application against the test database with the seeds applied. Authentication is replaced by a header
 * naming the user; everything behind it (tenant resolution, guard, permissions from the database, audit) is real.
 */
export async function startApp(
  options: {
    /** Extra environment for this app instance (for example a low quota). */
    env?: Record<string, string>;
    /** Replace providers, for example an external service by a fake. */
    configure?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
  } = {},
): Promise<Harness> {
  const users = new Map<string, string>();
  const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
  const resolver: PrincipalResolver = {
    resolve: async (req) => {
      const email = req.header("x-test-user");
      const id = email ? users.get(email) : undefined;
      if (!email || !id) return null;
      const role = (await pool.query("SELECT platform.platform_role_of($1) AS r", [id])).rows[0].r as
        "super_admin" | "support_agent" | null;
      return { userId: id, email, ...(role ? { platformRole: role } : {}) };
    },
  };
  Object.assign(process.env, {
    NODE_ENV: "test",
    PLATFORM_BASE_DOMAIN: "example.test",
    DATABASE_URL_APP: urls.app,
    DATABASE_URL_PLATFORM: urls.platform,
    VALKEY_URL: urls.valkey,
    S3_ENDPOINT: "http://127.0.0.1:1",
    S3_BUCKET: "x",
    S3_ACCESS_KEY_ID: "x",
    S3_SECRET_ACCESS_KEY: "x",
    TENANT_CACHE_TTL_SECONDS: "0",
    LOG_LEVEL: "silent",
    ...options.env,
  });
  await seed(urls.platform);
  for (const r of (await pool.query("SELECT id, email FROM platform.users")).rows)
    users.set(r.email as string, r.id as string);

  const { AppModule } = await import("../src/app.module.js");
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PRINCIPAL_RESOLVER)
    .useValue(resolver);
  const moduleRef = await (options.configure?.(builder) ?? builder).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();

  return {
    http: () => request(app.getHttpServer()),
    app,
    pool,
    as: (email) => ({ "x-test-user": email }),
    userId: (email) => {
      const id = users.get(email);
      if (!id) throw new Error(`Unknown test user ${email}`);
      return id;
    },
    addUser: async (email, name, tenantSlug, roleKey) => {
      const id = (
        await pool.query(
          "INSERT INTO platform.users(email, display_name) VALUES ($1,$2) ON CONFLICT (lower(email)) DO UPDATE SET display_name = EXCLUDED.display_name RETURNING id",
          [email, name],
        )
      ).rows[0].id as string;
      await pool.query(
        `INSERT INTO app.memberships(tenant_id, user_id, role_id)
         SELECT t.id, $1, r.id FROM platform.tenants t JOIN app.roles r ON r.tenant_id = t.id AND r.key = $3
          WHERE t.slug = $2 ON CONFLICT (tenant_id, user_id) DO NOTHING`,
        [id, tenantSlug, roleKey],
      );
      users.set(email, id);
      return id;
    },
    close: async () => {
      await app.close();
      await pool.end();
    },
  };
}
