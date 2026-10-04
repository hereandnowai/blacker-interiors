import { createTestDatabase } from "@designos/db/testing";
import { TEST_DB, urls } from "./env.js";

export default async function setup(): Promise<void> {
  await createTestDatabase({ adminUrl: urls.adminDb, ownerUrl: urls.owner, name: TEST_DB });
}
