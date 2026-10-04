import pg from "pg";
import { migrate } from "../src/migrate.js";
import { TEST_DB, urls } from "./env.js";

/** Recreates a throwaway database, then applies the real migrations. The dev database is never touched. */
export default async function setup(): Promise<void> {
  const admin = new pg.Client({ connectionString: urls.adminDb });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB}`);
    await admin.query(`REVOKE ALL ON DATABASE ${TEST_DB} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${TEST_DB} TO designos_app, designos_platform`);
  } finally {
    await admin.end();
  }
  await migrate(urls.owner);
}
