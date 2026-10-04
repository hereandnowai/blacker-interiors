import { describe, expect, it } from "vitest";
import { createKeycloakAdmin, KeycloakAdminError } from "../src/keycloak-admin.js";

interface Call {
  method: string;
  url: string;
  body: string | undefined;
}

/** Tiny in-memory Keycloak: organizations, users, memberships and realm role mappings. */
function fakeKeycloak(opts: { failAuth?: boolean; failOn?: string } = {}) {
  const calls: Call[] = [];
  const orgs: { id: string; alias: string; name: string }[] = [];
  const users: { id: string; email: string }[] = [];
  const members = new Map<string, Set<string>>();
  const roles = new Map<string, Set<string>>();
  let tokenFetches = 0;
  const json = (data: unknown, status = 200): Response =>
    new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

  const fetchImpl: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const method = init?.method ?? "GET";
    const body =
      typeof init?.body === "string"
        ? init.body
        : init?.body instanceof URLSearchParams
          ? init.body.toString()
          : undefined;
    calls.push({ method, url, body });
    if (url.endsWith("/realms/master/protocol/openid-connect/token")) {
      tokenFetches += 1;
      return Promise.resolve(
        opts.failAuth
          ? json({}, 401)
          : json({ access_token: `tok-${String(tokenFetches)}`, expires_in: 300 }),
      );
    }
    const path = url.split("/admin/realms/designos")[1] ?? "";
    if (opts.failOn && path.startsWith(opts.failOn) && method !== "GET")
      return Promise.resolve(json({}, 500));
    if (path.startsWith("/organizations?")) return Promise.resolve(json(orgs));
    if (path === "/organizations" && method === "POST") {
      const b = JSON.parse(body ?? "{}") as { alias: string; name: string };
      if (orgs.some((o) => o.alias === b.alias)) return Promise.resolve(json({}, 409));
      orgs.push({ id: `org-${String(orgs.length + 1)}`, alias: b.alias, name: b.name });
      return Promise.resolve(json({}, 201));
    }
    const memberMatch = /^\/organizations\/([^/]+)\/members/.exec(path);
    if (memberMatch) {
      const set = members.get(memberMatch[1] ?? "") ?? new Set<string>();
      members.set(memberMatch[1] ?? "", set);
      if (method === "POST") {
        set.add(JSON.parse(body ?? '""') as string);
        return Promise.resolve(json({}, 201));
      }
      return Promise.resolve(json([...set].map((id) => ({ id }))));
    }
    if (path.startsWith("/users?")) {
      const email = decodeURIComponent(/email=([^&]+)/.exec(path)?.[1] ?? "");
      return Promise.resolve(json(users.filter((u) => u.email === email)));
    }
    if (path === "/users" && method === "POST") {
      const b = JSON.parse(body ?? "{}") as { email: string };
      if (users.some((u) => u.email === b.email)) return Promise.resolve(json({}, 409));
      users.push({ id: `user-${String(users.length + 1)}`, email: b.email });
      return Promise.resolve(json({}, 201));
    }
    const roleMap = /^\/users\/([^/]+)\/role-mappings\/realm/.exec(path);
    if (roleMap) {
      const set = roles.get(roleMap[1] ?? "") ?? new Set<string>();
      roles.set(roleMap[1] ?? "", set);
      if (method === "GET") return Promise.resolve(json([...set].map((name) => ({ name }))));
      const list = JSON.parse(body ?? "[]") as { name: string }[];
      for (const r of list) {
        if (method === "POST") set.add(r.name);
        else set.delete(r.name);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    const roleDef = /^\/roles\/(.+)$/.exec(path);
    if (roleDef)
      return Promise.resolve(
        json({ id: `role-${roleDef[1] ?? ""}`, name: decodeURIComponent(roleDef[1] ?? "") }),
      );
    return Promise.resolve(json({}, 404));
  };
  return { fetchImpl, calls, orgs, users, members, roles, tokenFetches: () => tokenFetches };
}

const make = (kc: ReturnType<typeof fakeKeycloak>) =>
  createKeycloakAdmin({
    baseUrl: "http://kc.test/",
    realm: "designos",
    adminUsername: "a",
    adminPassword: "b",
    fetchImpl: kc.fetchImpl,
  });

describe("Keycloak admin client", () => {
  it("creates an organization once and finds it by alias afterwards", async () => {
    const kc = fakeKeycloak();
    const admin = make(kc);
    const first = await admin.ensureOrganization("blacker", "Blacker Interiors");
    const second = await admin.ensureOrganization("blacker", "Blacker Interiors");
    expect(second.id).toBe(first.id);
    expect(kc.orgs).toHaveLength(1);
    expect(await admin.findOrganization("nope")).toBeNull();
  });

  it("reuses one admin token until it nears expiry", async () => {
    const kc = fakeKeycloak();
    const admin = make(kc);
    await admin.findUser("a@x.example");
    await admin.findUser("b@x.example");
    expect(kc.tokenFetches()).toBe(1);
  });

  it("fails clearly when admin authentication is rejected", async () => {
    await expect(make(fakeKeycloak({ failAuth: true })).findUser("a@x.example")).rejects.toThrow(
      /authentication failed/,
    );
  });

  it("creates users with required actions and returns the existing one on a repeat", async () => {
    const kc = fakeKeycloak();
    const admin = make(kc);
    const u = await admin.ensureUser({
      email: "a@x.example",
      firstName: "A",
      lastName: "B",
      requiredActions: ["CONFIGURE_TOTP"],
    });
    expect(
      JSON.parse(kc.calls.find((c) => c.method === "POST" && c.url.endsWith("/users"))?.body ?? "{}"),
    ).toMatchObject({ requiredActions: ["CONFIGURE_TOTP"], emailVerified: false, enabled: true });
    expect((await admin.ensureUser({ email: "a@x.example", firstName: "A", lastName: "B" })).id).toBe(u.id);
    const defaults = await admin.ensureUser({ email: "b@x.example", firstName: "B", lastName: "C" });
    expect(defaults.email).toBe("b@x.example");
    expect(
      JSON.parse(kc.calls.filter((c) => c.method === "POST" && c.url.endsWith("/users")).at(-1)?.body ?? "{}")
        .requiredActions,
    ).toEqual(["UPDATE_PASSWORD", "VERIFY_EMAIL"]);
  });

  it("adds an organization member only once", async () => {
    const kc = fakeKeycloak();
    const admin = make(kc);
    const org = await admin.ensureOrganization("t", "T");
    const u = await admin.ensureUser({ email: "m@x.example", firstName: "M", lastName: "N" });
    await admin.ensureOrganizationMember(org.id, u.id);
    await admin.ensureOrganizationMember(org.id, u.id);
    expect(kc.calls.filter((c) => c.method === "POST" && c.url.includes("/members"))).toHaveLength(1);
  });

  it("grants and revokes a realm role idempotently", async () => {
    const kc = fakeKeycloak();
    const admin = make(kc);
    const u = await admin.ensureUser({ email: "r@x.example", firstName: "R", lastName: "S" });
    await admin.setRealmRole(u.id, "mfa-required", true);
    await admin.setRealmRole(u.id, "mfa-required", true);
    expect(await admin.realmRoles(u.id)).toEqual(["mfa-required"]);
    await admin.setRealmRole(u.id, "mfa-required", false);
    await admin.setRealmRole(u.id, "mfa-required", false);
    expect(await admin.realmRoles(u.id)).toEqual([]);
  });

  it("surfaces server errors as KeycloakAdminError", async () => {
    const kc = fakeKeycloak({ failOn: "/organizations" });
    await expect(make(kc).ensureOrganization("x", "X")).rejects.toBeInstanceOf(KeycloakAdminError);
    const kc2 = fakeKeycloak({ failOn: "/users" });
    await expect(
      make(kc2).ensureUser({ email: "e@x.example", firstName: "E", lastName: "F" }),
    ).rejects.toMatchObject({ status: 500 });
  });
});
