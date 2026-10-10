import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { seed } from "../src/seed.js";
import { urls } from "./env.js";
import { FIXTURES, newTag, type Ctx } from "./fixtures.js";

const platformPool = new pg.Pool({ connectionString: urls.platform, max: 4 });
const appPool = new pg.Pool({ connectionString: urls.app, max: 8 });
const A = randomUUID();
const B = randomUUID();
const rowIds: Record<string, { A: string; B: string }> = {};

async function insertTenant(id: string, slug: string, status = "active"): Promise<void> {
  await platformPool.query(
    "INSERT INTO platform.tenants(id,slug,name,status,region,base_currency,default_locale,length_unit,area_unit,timezone) VALUES ($1,$2,$2,$3,'IN','INR','en','mm','sqm','Asia/Kolkata')",
    [id, slug, status],
  );
}

/** Runs `fn` as the runtime role inside a transaction with the tenant pinned (or none), always rolled back. */
async function asApp<T>(tenant: string | null, fn: (q: Ctx["q"]) => Promise<T>): Promise<T> {
  const c = await appPool.connect();
  try {
    await c.query("BEGIN");
    if (tenant) await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
    return await fn((sql, params) => c.query(sql, params));
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
}

beforeAll(async () => {
  await insertTenant(A, "iso-a");
  await insertTenant(B, "iso-b");
  for (const [tenant, key] of [
    [A, "A"],
    [B, "B"],
  ] as const) {
    const tag = newTag();
    const q: Ctx["q"] = (sql, params) => platformPool.query(sql, params);
    const roleId = (
      await q("INSERT INTO app.roles(tenant_id,key,name) VALUES ($1,$2,'base') RETURNING id", [
        tenant,
        `base-${tag}`,
      ])
    ).rows[0].id as string;
    const ctx: Ctx = { q, roleId, userId: "" };
    for (const [table, build] of Object.entries(FIXTURES)) {
      const id = await build(ctx, tenant, `${key}${newTag()}`);
      rowIds[table] = { ...(rowIds[table] ?? { A: "", B: "" }), [key]: id };
    }
  }
});

afterAll(async () => {
  await Promise.all([platformPool.end(), appPool.end()]);
});

describe("coverage of the isolation suite", () => {
  it("has a fixture for every app.* table (add one when adding a table)", async () => {
    const { rows } = await platformPool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='app' ORDER BY 1",
    );
    expect(rows.map((r) => r.tablename as string)).toEqual(Object.keys(FIXTURES).sort());
  });

  it("enables and forces RLS on every app table and the fenced platform tables", async () => {
    const { rows } = await platformPool.query(
      `SELECT n.nspname||'.'||c.relname AS t, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
         FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='r' AND (n.nspname='app' OR (n.nspname='platform' AND c.relname IN ('tenants','users','quota_counters','feature_flags')))`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(11);
    for (const r of rows)
      expect({ table: r.t, rls: r.rls, forced: r.forced }).toEqual({ table: r.t, rls: true, forced: true });
  });

  it("gives the app role no BYPASSRLS and no ownership of any app table", async () => {
    const { rows } = await platformPool.query(
      "SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname='designos_app'",
    );
    expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    const owned = await platformPool.query(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='app' AND tableowner='designos_app'",
    );
    expect(owned.rows[0].n).toBe(0);
  });
});

describe.each(Object.keys(FIXTURES))("tenant isolation: app.%s", (table) => {
  const fq = `app.${table}`;
  const immutable = table === "audit_events";

  it("returns no rows without a tenant context", async () => {
    const n = await asApp(
      null,
      async (q) => (await q(`SELECT count(*)::int AS n FROM ${fq}`)).rows[0].n as number,
    );
    expect(n).toBe(0);
  });

  it("shows tenant B none of tenant A's rows and all of its own", async () => {
    await asApp(B, async (q) => {
      expect((await q(`SELECT count(*)::int AS n FROM ${fq} WHERE tenant_id=$1`, [A])).rows[0].n).toBe(0);
      const own = (await q(`SELECT tenant_id FROM ${fq}`)).rows;
      expect(own.length).toBeGreaterThan(0);
      expect(own.every((r) => r.tenant_id === B)).toBe(true);
    });
  });

  it("cannot read tenant A's row by primary key", async () => {
    const id = rowIds[table]?.A ?? "";
    await asApp(B, async (q) => {
      expect((await q(`SELECT 1 FROM ${fq} WHERE id=$1`, [id])).rowCount).toBe(0);
    });
  });

  it.skipIf(immutable)("cannot update tenant A's row", async () => {
    const id = rowIds[table]?.A ?? "";
    await asApp(B, async (q) => {
      expect((await q(`UPDATE ${fq} SET tenant_id = tenant_id WHERE id=$1`, [id])).rowCount).toBe(0);
    });
  });

  it.skipIf(immutable)("cannot delete tenant A's row", async () => {
    const id = rowIds[table]?.A ?? "";
    await asApp(B, async (q) => {
      expect((await q(`DELETE FROM ${fq} WHERE id=$1`, [id])).rowCount).toBe(0);
    });
  });

  it.runIf(immutable)("is append-only: update and delete are denied even for the owning tenant", async () => {
    const id = rowIds[table]?.B ?? "";
    await expect(asApp(B, (q) => q(`UPDATE ${fq} SET action='x' WHERE id=$1`, [id]))).rejects.toThrow(
      /permission denied/,
    );
    await expect(asApp(B, (q) => q(`DELETE FROM ${fq} WHERE id=$1`, [id]))).rejects.toThrow(
      /permission denied/,
    );
    await expect(platformPool.query(`DELETE FROM ${fq} WHERE id=$1`, [id])).rejects.toThrow(
      /permission denied/,
    );
  });

  it("rejects inserting a row for another tenant (WITH CHECK)", async () => {
    // The app role may not create platform users, so the membership case reuses one created by the platform role.
    const user = (
      await platformPool.query("INSERT INTO platform.users(email,keycloak_sub) VALUES ($1,$2) RETURNING id", [
        `forge-${newTag()}@iso.example`,
        `forge-${newTag()}`,
      ])
    ).rows[0].id as string;
    await expect(
      asApp(B, async (run) => {
        const ctx: Ctx = {
          q: run,
          roleId: (await run("SELECT id FROM app.roles LIMIT 1")).rows[0].id as string,
          userId: user,
        };
        // Forge a row that claims tenant A while the session is pinned to B.
        return FIXTURES[table]?.(ctx, A, `forge${newTag()}`);
      }),
    ).rejects.toThrow(/row-level security|violates|foreign key/);
  });
});

describe("platform tables and resolution", () => {
  it("lets a tenant read only its own tenants row", async () => {
    await asApp(A, async (q) => {
      const rows = (await q("SELECT id FROM platform.tenants")).rows;
      expect(rows.map((r) => r.id)).toEqual([A]);
    });
    await asApp(null, async (q) => {
      expect((await q("SELECT id FROM platform.tenants")).rowCount).toBe(0);
    });
  });

  it("shows only users who are members of the current tenant", async () => {
    await asApp(A, async (q) => {
      const subs = (await q("SELECT keycloak_sub FROM platform.users")).rows.map(
        (r) => r.keycloak_sub as string,
      );
      expect(subs.length).toBe(1);
      expect(subs[0]).toMatch(/^sub-A/);
    });
  });

  it("denies the app role access to platform-only tables", async () => {
    await expect(asApp(A, (q) => q("SELECT * FROM platform.platform_users"))).rejects.toThrow(
      /permission denied/,
    );
    await expect(asApp(A, (q) => q("SELECT * FROM platform.backup_runs"))).rejects.toThrow(
      /permission denied/,
    );
    await expect(asApp(A, (q) => q("SELECT * FROM platform.custom_hostnames"))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("fences quota counters and feature flags per tenant, with a read-only platform pool", async () => {
    await platformPool.query(
      "INSERT INTO platform.quota_counters(tenant_id,scope,key,period,cap) VALUES ($1,'ai','floorplan','2026-10',20),($2,'ai','floorplan','2026-10',20),(NULL,'ai','groq-pool','day',1000)",
      [A, B],
    );
    await platformPool.query(
      "INSERT INTO platform.feature_flags(key,tenant_id,enabled) VALUES ('x.global',NULL,true),('x.a',$1,true),('x.b',$2,true)",
      [A, B],
    );
    await asApp(A, async (q) => {
      expect(
        (await q("SELECT key FROM platform.quota_counters ORDER BY key")).rows.map((r) => r.key),
      ).toEqual(["floorplan", "groq-pool"]);
      expect((await q("SELECT key FROM platform.feature_flags ORDER BY key")).rows.map((r) => r.key)).toEqual(
        ["x.a", "x.global"],
      );
      expect(
        (await q("UPDATE platform.quota_counters SET used=used+1 WHERE tenant_id IS NULL")).rowCount,
      ).toBe(0);
    });
  });

  it("resolves tenants by slug and only verified active hostnames, and hides everything else", async () => {
    await insertTenant(randomUUID(), "iso-suspended", "suspended");
    await platformPool.query(
      "INSERT INTO platform.custom_hostnames(tenant_id,hostname,status,ssl_status) VALUES ($1,'design.a.example','active','active'),($1,'pending.a.example','pending','pending'),($1,'half.a.example','active','pending')",
      [A],
    );
    const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
    try {
      expect(await db.resolveTenantBySlug("iso-a")).toEqual({ id: A, slug: "iso-a" });
      expect(await db.resolveTenantBySlug("ISO-A")).toEqual({ id: A, slug: "iso-a" });
      expect(await db.resolveTenantBySlug("iso-suspended")).toBeNull();
      expect(await db.resolveTenantBySlug("nope")).toBeNull();
      expect(await db.resolveTenantByHost("design.a.example")).toEqual({ id: A, slug: "iso-a" });
      expect(await db.resolveTenantByHost("DESIGN.A.EXAMPLE")).toEqual({ id: A, slug: "iso-a" });
      expect(await db.resolveTenantByHost("pending.a.example")).toBeNull();
      expect(await db.resolveTenantByHost("half.a.example")).toBeNull();
      expect(await db.resolveTenantByHost("unknown.example")).toBeNull();
    } finally {
      await db.close();
    }
  });
});

describe("tenant-scoped client", () => {
  it("never leaks context between concurrent transactions", async () => {
    const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
    try {
      const read = (t: string) =>
        db.withTenant(t, (tx) => tx.teams.findMany({ select: { tenant_id: true } }));
      const results = await Promise.all(Array.from({ length: 24 }, (_, i) => read(i % 2 === 0 ? A : B)));
      results.forEach((rows, i) => {
        expect(rows.length).toBeGreaterThan(0);
        expect(new Set(rows.map((r) => r.tenant_id))).toEqual(new Set([i % 2 === 0 ? A : B]));
      });
    } finally {
      await db.close();
    }
  });

  it("rejects malformed tenant ids and platform access without a reason", async () => {
    const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });
    try {
      await expect(db.withTenant("'; drop table x; --", () => Promise.resolve(1))).rejects.toThrow(
        /Invalid tenant id/,
      );
      await expect(db.asPlatform("", () => Promise.resolve(1))).rejects.toThrow(/reason is required/);
      const seen: string[] = [];
      const audited = createDb({
        appUrl: urls.app,
        platformUrl: urls.platform,
        onPlatformUse: (r) => seen.push(r),
      });
      await audited.asPlatform("count tenants for health page", (tx) => tx.tenants.count());
      expect(seen).toEqual(["count tenants for health page"]);
      await audited.close();
    } finally {
      await db.close();
    }
  });
});

describe("seeds", () => {
  it("creates Blacker and the UAE test tenant idempotently with roles, permissions and members", async () => {
    await seed(urls.platform);
    await seed(urls.platform);
    const { rows } = await platformPool.query(
      `SELECT t.slug, t.base_currency, t.default_locale, t.length_unit, t.area_unit, t.ai_enabled,
              (SELECT count(*)::int FROM app.roles r WHERE r.tenant_id=t.id) AS roles,
              (SELECT count(*)::int FROM app.memberships m WHERE m.tenant_id=t.id) AS members
         FROM platform.tenants t WHERE t.slug IN ('blacker','test-interiors') ORDER BY t.slug`,
    );
    expect(rows).toEqual([
      {
        slug: "blacker",
        base_currency: "INR",
        default_locale: "en",
        length_unit: "ft",
        area_unit: "sqft",
        ai_enabled: true,
        roles: 9,
        members: 4,
      },
      {
        slug: "test-interiors",
        base_currency: "AED",
        default_locale: "ar",
        length_unit: "m",
        area_unit: "sqm",
        ai_enabled: false,
        roles: 9,
        members: 2, // the admin and a sales manager, so both workspaces can run the lead-to-project flow
      },
    ]);
  });

  it("gives Blacker the catalogue of its reference estimate once, and leaves the other workspace's empty", async () => {
    await seed(urls.platform);
    const { rows } = await platformPool.query(
      `SELECT t.slug,
              (SELECT count(*)::int FROM app.catalog_items i WHERE i.tenant_id=t.id) AS items,
              (SELECT count(*)::int FROM app.price_lists p WHERE p.tenant_id=t.id AND p.name='Rate card 2026') AS lists,
              (SELECT count(*)::int FROM app.price_list_items x JOIN app.price_lists p ON p.id=x.price_list_id
                WHERE x.tenant_id=t.id AND p.name='Rate card 2026') AS prices
         FROM platform.tenants t WHERE t.slug IN ('blacker','test-interiors') ORDER BY t.slug`,
    );
    expect(rows[0]).toEqual({ slug: "blacker", items: 42, lists: 1, prices: 31 });
    expect(rows[1]).toMatchObject({ slug: "test-interiors", lists: 0, prices: 0 });
    // The rates are the ones printed on the estimate, in paise.
    const rates = await platformPool.query(
      `SELECT i.code, x.sell_minor::int AS sell, x.cost_minor FROM app.price_list_items x
         JOIN app.catalog_items i ON i.id=x.catalog_item_id
         JOIN platform.tenants t ON t.id=x.tenant_id
        WHERE t.slug='blacker' AND i.code IN ('K-LOFT','K-BASE','FALSE-CEIL','DESIGN') ORDER BY i.code`,
    );
    expect(rates.rows).toEqual([
      { code: "DESIGN", sell: 2500000, cost_minor: null },
      { code: "FALSE-CEIL", sell: 16500, cost_minor: null },
      { code: "K-BASE", sell: 165000, cost_minor: null },
      { code: "K-LOFT", sell: 95000, cost_minor: null },
    ]);
  });
});
