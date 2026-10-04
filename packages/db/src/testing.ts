import pg from "pg";
import { migrate } from "./migrate.js";

export interface TestDbOptions {
  /** Admin URL (owner role, `postgres` database). */
  adminUrl: string;
  /** Owner URL for the new database. */
  ownerUrl: string;
  name: string;
}

/** Recreates a throwaway database with the real migrations applied. Never touches the dev database. */
export async function createTestDatabase(o: TestDbOptions): Promise<void> {
  if (!/^[a-z0-9_]+$/.test(o.name)) throw new Error("Invalid database name");
  const admin = new pg.Client({ connectionString: o.adminUrl });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${o.name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${o.name}`);
    await admin.query(`REVOKE ALL ON DATABASE ${o.name} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${o.name} TO designos_app, designos_platform`);
  } finally {
    await admin.end();
  }
  await migrate(o.ownerUrl);
}
