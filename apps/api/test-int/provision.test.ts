import { createKeycloakAdmin } from "@designos/auth";
import { seed } from "@designos/db";
import { describe, expect, it } from "vitest";
import { provisionKeycloak } from "../scripts/provision-keycloak.js";
import { urls } from "./env.js";

const KC = process.env.KEYCLOAK_URL ?? "http://127.0.0.1:58080";
const up = await fetch(`${KC}/realms/designos/.well-known/openid-configuration`, {
  signal: AbortSignal.timeout(3000),
})
  .then((r) => r.ok)
  .catch(() => false);
if (!up && process.env.REQUIRE_KEYCLOAK === "1")
  throw new Error(`REQUIRE_KEYCLOAK=1 but ${KC} is unreachable`);

const admin = createKeycloakAdmin({
  baseUrl: KC,
  realm: "designos",
  adminUsername: process.env.KC_BOOTSTRAP_ADMIN_USERNAME ?? "kcadmin",
  adminPassword: process.env.KC_BOOTSTRAP_ADMIN_PASSWORD ?? "dev-kcadmin-pw",
});

describe.skipIf(!up)("keycloak tenant provisioning", () => {
  it("creates one organization per tenant, adds members and sets MFA for admins; rerunning changes nothing", async () => {
    await seed(urls.platform);
    const first = await provisionKeycloak({ platformUrl: urls.platform, admin });
    expect(first.organizations).toEqual(expect.arrayContaining(["blacker", "test-interiors"]));
    expect(first.members).toBeGreaterThanOrEqual(3);

    const blacker = await admin.findOrganization("blacker");
    expect(blacker).not.toBeNull();
    const adminUser = await admin.findUser("admin@blacker.example");
    const designer = await admin.findUser("designer@blacker.example");
    expect(adminUser && designer).toBeTruthy();
    expect(await admin.realmRoles(adminUser?.id ?? "")).toContain("mfa-required");
    expect(await admin.realmRoles(designer?.id ?? "")).not.toContain("mfa-required");

    const second = await provisionKeycloak({ platformUrl: urls.platform, admin });
    expect(second.organizations).toEqual(first.organizations);
    const again = await admin.ensureOrganization("blacker", "Blacker Interiors");
    expect(again.id).toBe(blacker?.id);
  });

  it("only creates missing users when asked, with required setup actions", async () => {
    const before = await admin.findUser("never-created@blacker.example");
    expect(before).toBeNull();
    const user = await admin.ensureUser({
      email: "invitee@blacker.example",
      firstName: "In",
      lastName: "Vitee",
      requiredActions: ["UPDATE_PASSWORD", "CONFIGURE_TOTP"],
    });
    expect(user.email).toBe("invitee@blacker.example");
    expect(
      (await admin.ensureUser({ email: "invitee@blacker.example", firstName: "x", lastName: "y" })).id,
    ).toBe(user.id);
  });
});
