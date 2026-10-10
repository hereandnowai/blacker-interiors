#!/usr/bin/env node
// Generates infra/keycloak/realm-designos.json (production-safe) and realm-designos.dev.json (adds dev users and a
// direct-grant test client). Run: node infra/keycloak/generate-realm.mjs [--check]. CI uses --check to detect drift.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL(".", import.meta.url));

const audienceMapper = {
  name: "audience-designos-api",
  protocol: "openid-connect",
  protocolMapper: "oidc-audience-mapper",
  consentRequired: false,
  config: {
    "included.client.audience": "designos-api",
    "id.token.claim": "false",
    "access.token.claim": "true",
  },
};

const base = (dev) => ({
  realm: "designos",
  enabled: true,
  displayName: "DesignOS",
  loginTheme: "designos",
  sslRequired: dev ? "none" : "external",
  registrationAllowed: false,
  loginWithEmailAllowed: true,
  duplicateEmailsAllowed: false,
  resetPasswordAllowed: true,
  editUsernameAllowed: false,
  verifyEmail: !dev,
  bruteForceProtected: true,
  failureFactor: 5,
  maxFailureWaitSeconds: 900,
  passwordPolicy: "length(12) and notUsername and passwordHistory(3)",
  internationalizationEnabled: true,
  supportedLocales: ["en", "ar", "ta"],
  defaultLocale: "en",
  organizationsEnabled: true,
  accessTokenLifespan: 300,
  ssoSessionIdleTimeout: 1800,
  ssoSessionMaxLifespan: 36000,
  roles: {
    realm: [
      {
        name: "mfa-required",
        description:
          "Users with this role must complete TOTP at every browser login (Admin and Super Admin).",
      },
    ],
  },
  clients: [
    {
      clientId: "designos-web",
      name: "DesignOS web (BFF)",
      enabled: true,
      protocol: "openid-connect",
      publicClient: false,
      secret: "${DESIGNOS_WEB_CLIENT_SECRET}",
      standardFlowEnabled: true,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: false,
      serviceAccountsEnabled: false,
      rootUrl: "${PLATFORM_URL}",
      redirectUris: ["${PLATFORM_URL}/*", ...(dev ? ["http://localhost:3400/*"] : [])],
      webOrigins: ["+"],
      attributes: {
        "pkce.code.challenge.method": "S256",
        "post.logout.redirect.uris": ["${PLATFORM_URL}/*", ...(dev ? ["http://localhost:3400/*"] : [])].join(
          "##",
        ),
        "access.token.lifespan": "300",
      },
      protocolMappers: [audienceMapper],
    },
    {
      clientId: "designos-api",
      name: "DesignOS API (audience only)",
      enabled: true,
      bearerOnly: true,
      publicClient: false,
    },
    ...(dev
      ? [
          {
            clientId: "designos-cli",
            name: "Dev and test client (direct grant). Never present in the production realm.",
            enabled: true,
            publicClient: true,
            standardFlowEnabled: false,
            directAccessGrantsEnabled: true,
            protocolMappers: [audienceMapper],
          },
        ]
      : []),
  ],
  authenticationFlows: [
    {
      alias: "designos-browser",
      description: "Browser flow with TOTP required for users holding the mfa-required realm role.",
      providerId: "basic-flow",
      topLevel: true,
      builtIn: false,
      authenticationExecutions: [
        {
          authenticator: "auth-cookie",
          authenticatorFlow: false,
          requirement: "ALTERNATIVE",
          priority: 10,
          userSetupAllowed: false,
        },
        {
          authenticator: "identity-provider-redirector",
          authenticatorFlow: false,
          requirement: "ALTERNATIVE",
          priority: 25,
          userSetupAllowed: false,
        },
        {
          flowAlias: "designos-browser-forms",
          authenticatorFlow: true,
          requirement: "ALTERNATIVE",
          priority: 30,
          userSetupAllowed: false,
        },
      ],
    },
    {
      alias: "designos-browser-forms",
      providerId: "basic-flow",
      topLevel: false,
      builtIn: false,
      authenticationExecutions: [
        {
          authenticator: "auth-username-password-form",
          authenticatorFlow: false,
          requirement: "REQUIRED",
          priority: 10,
          userSetupAllowed: false,
        },
        {
          flowAlias: "designos-browser-conditional-otp",
          authenticatorFlow: true,
          requirement: "CONDITIONAL",
          priority: 20,
          userSetupAllowed: false,
        },
      ],
    },
    {
      alias: "designos-browser-conditional-otp",
      providerId: "basic-flow",
      topLevel: false,
      builtIn: false,
      authenticationExecutions: [
        {
          authenticator: "conditional-user-role",
          authenticatorConfig: "mfa-required-role",
          authenticatorFlow: false,
          requirement: "REQUIRED",
          priority: 10,
          userSetupAllowed: false,
        },
        {
          authenticator: "auth-otp-form",
          authenticatorFlow: false,
          requirement: "REQUIRED",
          priority: 20,
          userSetupAllowed: false,
        },
      ],
    },
  ],
  authenticatorConfig: [
    { alias: "mfa-required-role", config: { condUserRole: "mfa-required", negate: "false" } },
  ],
  browserFlow: "designos-browser",
  ...(dev ? { users: devUsers() } : {}),
});

function devUsers() {
  const pw = [{ type: "password", value: "Dev-only-Passw0rd!", temporary: false }];
  const user = (email, first, last, mfa) => ({
    username: email,
    email,
    emailVerified: true,
    enabled: true,
    firstName: first,
    lastName: last,
    credentials: pw,
    realmRoles: mfa ? ["mfa-required"] : [],
  });
  return [
    user("admin@blacker.example", "Blacker", "Admin", true),
    user("designer@blacker.example", "Blacker", "Designer", false),
    user("estimator@blacker.example", "Blacker", "Estimator", false),
    user("sales@blacker.example", "Blacker", "Sales", false),
    user("admin@test-interiors.example", "Test", "Admin", true),
    user("sales@test-interiors.example", "Test", "Sales", false),
    user("super@designos.example", "Platform", "Super", true),
  ];
}

const outputs = [
  ["realm-designos.json", base(false)],
  ["realm-designos.dev.json", base(true)],
];
let drift = false;
for (const [file, data] of outputs) {
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const path = dir + file;
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(path, "utf8");
    } catch {
      /* missing */
    }
    if (current !== text) {
      console.error(`${file} is out of date. Run: node infra/keycloak/generate-realm.mjs`);
      drift = true;
    }
  } else {
    writeFileSync(path, text);
    console.log(`wrote ${file}`);
  }
}
process.exit(drift ? 1 : 0);
