import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client.js";
import { urls } from "./env.js";

const pool = new pg.Pool({ connectionString: urls.platform, max: 2 });
const db = createDb({ appUrl: urls.app, platformUrl: urls.platform });

afterAll(async () => {
  await db.close();
  await pool.end();
});

const mkUser = async (email: string, sub: string | null = null, status = "active"): Promise<string> =>
  (
    await pool.query("INSERT INTO platform.users(email,keycloak_sub,status) VALUES ($1,$2,$3) RETURNING id", [
      email,
      sub,
      status,
    ])
  ).rows[0].id as string;

describe("resolve_user_for_login", () => {
  it("links a pre-provisioned user by verified email on first login, then resolves by subject", async () => {
    const id = await mkUser(`first-${randomUUID().slice(0, 6)}@id.example`);
    const email = (await pool.query("SELECT email FROM platform.users WHERE id=$1", [id])).rows[0]
      .email as string;
    const sub = `sub-${randomUUID()}`;
    expect(await db.resolveUserForLogin(sub, email.toUpperCase(), true)).toMatchObject({
      id,
      platformRole: null,
    });
    expect(
      (await pool.query("SELECT keycloak_sub FROM platform.users WHERE id=$1", [id])).rows[0].keycloak_sub,
    ).toBe(sub);
    // later logins match on the subject even if the email claim changed
    expect(await db.resolveUserForLogin(sub, "renamed@id.example", false)).toMatchObject({ id });
  });

  it("does not link on an unverified email", async () => {
    const email = `unverified-${randomUUID().slice(0, 6)}@id.example`;
    const id = await mkUser(email);
    expect(await db.resolveUserForLogin(`sub-${randomUUID()}`, email, false)).toBeNull();
    expect(
      (await pool.query("SELECT keycloak_sub FROM platform.users WHERE id=$1", [id])).rows[0].keycloak_sub,
    ).toBeNull();
  });

  it("never re-links a user that already has a different subject (account takeover by email)", async () => {
    const email = `taken-${randomUUID().slice(0, 6)}@id.example`;
    await mkUser(email, `sub-owner-${randomUUID()}`);
    expect(await db.resolveUserForLogin(`sub-attacker-${randomUUID()}`, email, true)).toBeNull();
  });

  it("returns null for unknown and disabled users (no implicit account creation)", async () => {
    expect(await db.resolveUserForLogin(`sub-${randomUUID()}`, "nobody@id.example", true)).toBeNull();
    const email = `off-${randomUUID().slice(0, 6)}@id.example`;
    await mkUser(email, null, "disabled");
    expect(await db.resolveUserForLogin(`sub-${randomUUID()}`, email, true)).toBeNull();
    const before = (
      await pool.query("SELECT count(*)::int AS n FROM platform.users WHERE lower(email)='nobody@id.example'")
    ).rows[0].n as number;
    expect(before).toBe(0);
  });
});

describe("platform_role_of", () => {
  const roleOf = async (id: string): Promise<string | null> =>
    (await pool.query("SELECT platform.platform_role_of($1) AS r", [id])).rows[0].r as string | null;

  it("grants super_admin always and support_agent only inside its access window", async () => {
    const sa = await mkUser(`sa-${randomUUID().slice(0, 6)}@id.example`);
    await pool.query("INSERT INTO platform.platform_users(user_id,role) VALUES ($1,'super_admin')", [sa]);
    expect(await roleOf(sa)).toBe("super_admin");

    const noWindow = await mkUser(`agent1-${randomUUID().slice(0, 6)}@id.example`);
    await pool.query("INSERT INTO platform.platform_users(user_id,role) VALUES ($1,'support_agent')", [
      noWindow,
    ]);
    expect(await roleOf(noWindow)).toBeNull();

    const open = await mkUser(`agent2-${randomUUID().slice(0, 6)}@id.example`);
    await pool.query(
      "INSERT INTO platform.platform_users(user_id,role,support_access_expires_at) VALUES ($1,'support_agent', now() + interval '1 hour')",
      [open],
    );
    expect(await roleOf(open)).toBe("support_agent");

    const expired = await mkUser(`agent3-${randomUUID().slice(0, 6)}@id.example`);
    await pool.query(
      "INSERT INTO platform.platform_users(user_id,role,support_access_expires_at) VALUES ($1,'support_agent', now() - interval '1 minute')",
      [expired],
    );
    expect(await roleOf(expired)).toBeNull();
    expect(await roleOf(randomUUID())).toBeNull();
  });
});
