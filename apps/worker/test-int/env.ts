const host = process.env.PGHOST ?? "127.0.0.1";
const port = process.env.POSTGRES_PORT ?? "55432";
const pw = {
  owner: process.env.POSTGRES_OWNER_PASSWORD ?? "dev-owner-pw",
  app: process.env.POSTGRES_APP_PASSWORD ?? "dev-app-pw",
  platform: process.env.POSTGRES_PLATFORM_PASSWORD ?? "dev-platform-pw",
};
export const TEST_DB = "designos_test_worker";
const url = (u: string, p: string, db: string): string => `postgresql://${u}:${p}@${host}:${port}/${db}`;
export const urls = {
  adminDb: url("designos_owner", pw.owner, "postgres"),
  owner: url("designos_owner", pw.owner, TEST_DB),
  app: url("designos_app", pw.app, TEST_DB),
  platform: url("designos_platform", pw.platform, TEST_DB),
  valkey: `redis://127.0.0.1:${process.env.VALKEY_PORT ?? "56379"}`,
};
