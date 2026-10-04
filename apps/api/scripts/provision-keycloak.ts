import { createKeycloakAdmin, type KeycloakAdmin } from "@designos/auth";
import { createDb } from "@designos/db";

/** Roles whose holders must complete TOTP at every browser login (the realm's conditional OTP step keys off this role). */
export const MFA_ROLE_KEYS = new Set(["owner_admin"]);

export interface ProvisionResult {
  organizations: string[];
  members: number;
  createdUsers: number;
}

/**
 * Syncs Keycloak with the platform database: one Organization per active tenant (alias = slug), every active member
 * added to it, and the `mfa-required` realm role set for admins. Users that do not yet exist in Keycloak are only
 * created when `createMissingUsers` is true (they get UPDATE_PASSWORD, VERIFY_EMAIL and, for admins, CONFIGURE_TOTP).
 */
export async function provisionKeycloak(options: {
  platformUrl: string;
  admin: KeycloakAdmin;
  createMissingUsers?: boolean;
}): Promise<ProvisionResult> {
  const db = createDb({ appUrl: options.platformUrl, platformUrl: options.platformUrl });
  const result: ProvisionResult = { organizations: [], members: 0, createdUsers: 0 };
  try {
    const tenants = await db.asPlatform("provision keycloak organizations", (tx) =>
      tx.tenants.findMany({
        where: { status: { in: ["trial", "active"] } },
        select: { id: true, slug: true, name: true },
        orderBy: { slug: "asc" },
      }),
    );
    for (const tenant of tenants) {
      const org = await options.admin.ensureOrganization(tenant.slug, tenant.name);
      result.organizations.push(tenant.slug);
      const members = await db.asPlatform(`read members of ${tenant.slug} for keycloak sync`, (tx) =>
        tx.memberships.findMany({
          where: { tenant_id: tenant.id, status: "active" },
          select: {
            users: { select: { email: true, display_name: true } },
            roles: { select: { key: true } },
          },
        }),
      );
      for (const m of members) {
        const isAdmin = MFA_ROLE_KEYS.has(m.roles.key);
        let user = await options.admin.findUser(m.users.email);
        if (!user && options.createMissingUsers) {
          const [first = "User", ...rest] = (m.users.display_name ?? m.users.email).split(" ");
          user = await options.admin.ensureUser({
            email: m.users.email,
            firstName: first,
            lastName: rest.join(" ") || "-",
            requiredActions: isAdmin
              ? ["UPDATE_PASSWORD", "VERIFY_EMAIL", "CONFIGURE_TOTP"]
              : ["UPDATE_PASSWORD", "VERIFY_EMAIL"],
          });
          result.createdUsers += 1;
        }
        if (!user) continue;
        await options.admin.ensureOrganizationMember(org.id, user.id);
        await options.admin.setRealmRole(user.id, "mfa-required", isAdmin);
        result.members += 1;
      }
    }
  } finally {
    await db.close();
  }
  return result;
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  const env = process.env;
  const need = (k: string): string =>
    env[k] ??
    (() => {
      throw new Error(`${k} is required`);
    })();
  const admin = createKeycloakAdmin({
    baseUrl: need("KEYCLOAK_ADMIN_URL"),
    realm: env.KEYCLOAK_REALM ?? "designos",
    adminUsername: need("KC_BOOTSTRAP_ADMIN_USERNAME"),
    adminPassword: need("KC_BOOTSTRAP_ADMIN_PASSWORD"),
  });
  void provisionKeycloak({
    platformUrl: need("DATABASE_URL_PLATFORM"),
    admin,
    createMissingUsers: process.argv.includes("--create-users"),
  }).then((r) => {
    console.log(JSON.stringify(r));
  });
}
