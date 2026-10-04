/**
 * Minimal Keycloak admin REST client for tenant onboarding (ADR-0002): one Organization per tenant, users, the
 * `mfa-required` realm role. Uses fetch only; no admin SDK dependency. Every operation is idempotent.
 */
export interface KeycloakAdminOptions {
  baseUrl: string;
  realm: string;
  /** Admin credentials from the master realm (bootstrap admin or a dedicated service account). */
  adminUsername: string;
  adminPassword: string;
  fetchImpl?: typeof fetch;
}

export interface OrganizationRef {
  id: string;
  alias: string;
}

export interface UserRef {
  id: string;
  email: string;
}

export class KeycloakAdminError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createKeycloakAdmin(options: KeycloakAdminOptions) {
  const f = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/$/, "");
  let cached: { token: string; expiresAt: number } | undefined;

  async function token(): Promise<string> {
    if (cached && cached.expiresAt > Date.now() + 10_000) return cached.token;
    const res = await f(`${base}/realms/master/protocol/openid-connect/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "password",
        client_id: "admin-cli",
        username: options.adminUsername,
        password: options.adminPassword,
      }),
    });
    if (!res.ok) throw new KeycloakAdminError(res.status, "Keycloak admin authentication failed");
    const body = (await res.json()) as { access_token: string; expires_in: number };
    cached = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
    return cached.token;
  }

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${await token()}`);
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    return f(`${base}/admin/realms/${options.realm}${path}`, { ...init, headers });
  }

  async function json<T>(path: string): Promise<T> {
    const res = await call(path);
    if (!res.ok) throw new KeycloakAdminError(res.status, `GET ${path} failed`);
    return (await res.json()) as T;
  }

  /** Keycloak's organization search matches name or domain, not alias, so aliases are matched client side. */
  async function findOrganization(alias: string): Promise<OrganizationRef | null> {
    const list = await json<{ id: string; alias: string }[]>("/organizations?first=0&max=1000");
    const hit = list.find((o) => o.alias === alias);
    return hit ? { id: hit.id, alias: hit.alias } : null;
  }

  async function ensureOrganization(alias: string, name: string): Promise<OrganizationRef> {
    const existing = await findOrganization(alias);
    if (existing) return existing;
    const res = await call("/organizations", {
      method: "POST",
      body: JSON.stringify({ name, alias, enabled: true }),
    });
    if (res.status !== 201 && res.status !== 409)
      throw new KeycloakAdminError(res.status, `Creating organization ${alias} failed`);
    const created = await findOrganization(alias);
    if (!created) throw new KeycloakAdminError(500, `Organization ${alias} not found after creation`);
    return created;
  }

  async function findUser(email: string): Promise<UserRef | null> {
    const list = await json<{ id: string; email: string }[]>(
      `/users?email=${encodeURIComponent(email)}&exact=true`,
    );
    const hit = list[0];
    return hit ? { id: hit.id, email: hit.email } : null;
  }

  async function ensureUser(input: {
    email: string;
    firstName: string;
    lastName: string;
    requiredActions?: string[];
  }): Promise<UserRef> {
    const existing = await findUser(input.email);
    if (existing) return existing;
    const res = await call("/users", {
      method: "POST",
      body: JSON.stringify({
        username: input.email,
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        enabled: true,
        emailVerified: false,
        requiredActions: input.requiredActions ?? ["UPDATE_PASSWORD", "VERIFY_EMAIL"],
      }),
    });
    if (res.status !== 201 && res.status !== 409)
      throw new KeycloakAdminError(res.status, `Creating user failed`);
    const created = await findUser(input.email);
    if (!created) throw new KeycloakAdminError(500, "User not found after creation");
    return created;
  }

  async function ensureOrganizationMember(orgId: string, userId: string): Promise<void> {
    const members = await json<{ id: string }[]>(`/organizations/${orgId}/members?first=0&max=1000`);
    if (members.some((m) => m.id === userId)) return;
    const res = await call(`/organizations/${orgId}/members`, {
      method: "POST",
      body: JSON.stringify(userId),
    });
    if (res.status !== 201 && res.status !== 409)
      throw new KeycloakAdminError(res.status, "Adding organization member failed");
  }

  async function realmRoles(userId: string): Promise<string[]> {
    return (await json<{ name: string }[]>(`/users/${userId}/role-mappings/realm`)).map((r) => r.name);
  }

  async function setRealmRole(userId: string, role: string, present: boolean): Promise<void> {
    const has = (await realmRoles(userId)).includes(role);
    if (has === present) return;
    const def = await json<{ id: string; name: string }>(`/roles/${encodeURIComponent(role)}`);
    const res = await call(`/users/${userId}/role-mappings/realm`, {
      method: present ? "POST" : "DELETE",
      body: JSON.stringify([{ id: def.id, name: def.name }]),
    });
    if (!res.ok) throw new KeycloakAdminError(res.status, `Updating realm role ${role} failed`);
  }

  return {
    findOrganization,
    ensureOrganization,
    findUser,
    ensureUser,
    ensureOrganizationMember,
    realmRoles,
    setRealmRole,
  };
}

export type KeycloakAdmin = ReturnType<typeof createKeycloakAdmin>;
