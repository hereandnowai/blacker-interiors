import pg from "pg";

const KC = process.env.KEYCLOAK_URL ?? "http://127.0.0.1:58080";
const ADMIN_USER = process.env.KC_BOOTSTRAP_ADMIN_USERNAME ?? "kcadmin";
const ADMIN_PASS = process.env.KC_BOOTSTRAP_ADMIN_PASSWORD ?? "dev-kcadmin-pw";

/**
 * Every run starts from a known state: the MFA test users are not enrolled, so the "configure OTP" step is exercised.
 * The OTP secret is read from Keycloak's enrolment page and kept in memory for the run.
 */
export default async function globalSetup(): Promise<void> {
  const tokenRes = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      username: ADMIN_USER,
      password: ADMIN_PASS,
    }),
  });
  if (!tokenRes.ok)
    throw new Error(`Keycloak admin login failed (${String(tokenRes.status)}). Is Keycloak running?`);
  const token = ((await tokenRes.json()) as { access_token: string }).access_token;
  const headers = { Authorization: `Bearer ${token}` };
  for (const email of ["admin@blacker.example", "admin@test-interiors.example", "super@designos.example"]) {
    const users = (await (
      await fetch(`${KC}/admin/realms/designos/users?email=${encodeURIComponent(email)}&exact=true`, {
        headers,
      })
    ).json()) as { id: string }[];
    const id = users[0]?.id;
    if (!id) throw new Error(`Test user ${email} missing from the realm`);
    const creds = (await (
      await fetch(`${KC}/admin/realms/designos/users/${id}/credentials`, { headers })
    ).json()) as { id: string; type: string }[];
    for (const c of creds.filter((x) => x.type === "otp")) {
      await fetch(`${KC}/admin/realms/designos/users/${id}/credentials/${c.id}`, {
        method: "DELETE",
        headers,
      });
    }
  }

  // Consent records are append-only in the product; the test database is reset here so the banner starts from a known state.
  const dbUrl = process.env.DATABASE_URL_PLATFORM;
  if (dbUrl) {
    const client = new pg.Client({ connectionString: dbUrl });
    await client.connect();
    try {
      await client.query(
        "DELETE FROM app.consents WHERE subject_kind = 'user' AND subject_ref IN (SELECT id::text FROM platform.users WHERE email = 'designer@blacker.example')",
      );
    } finally {
      await client.end();
    }
  }
}
