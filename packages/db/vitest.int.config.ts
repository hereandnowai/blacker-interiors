import { defineConfig } from "vitest/config";
// Integration tests need the compose Postgres (infra/compose/node-a/data.yml). Run: pnpm run test:integration
export default defineConfig({
  test: {
    include: ["test-int/**/*.test.ts"],
    globalSetup: ["test-int/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
