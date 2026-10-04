import { defineConfig } from "prisma/config";

// Introspection and generation use the owner URL; runtime clients get role-specific URLs through @designos/db.
export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url:
      process.env.DATABASE_URL_OWNER ?? "postgresql://designos_owner:dev-owner-pw@127.0.0.1:55432/designos",
  },
});
