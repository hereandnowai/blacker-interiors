const host = process.env.PGHOST ?? "127.0.0.1";
const port = process.env.POSTGRES_PORT ?? "55432";
const owner = process.env.POSTGRES_OWNER_PASSWORD ?? "dev-owner-pw";
const app = process.env.POSTGRES_APP_PASSWORD ?? "dev-app-pw";
const platform = process.env.POSTGRES_PLATFORM_PASSWORD ?? "dev-platform-pw";
export const TEST_DB = "designos_test";
export const url = (user: string, pw: string, db: string): string =>
  `postgresql://${user}:${pw}@${host}:${port}/${db}`;
export const urls = {
  adminDb: url("designos_owner", owner, "postgres"),
  owner: url("designos_owner", owner, TEST_DB),
  app: url("designos_app", app, TEST_DB),
  platform: url("designos_platform", platform, TEST_DB),
};
