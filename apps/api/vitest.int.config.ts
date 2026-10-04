import { defineConfig } from "vitest/config";
// Needs the compose data stack (Postgres + Valkey): pnpm run dev:up
export default defineConfig({
  test: {
    include: ["test-int/**/*.test.ts"],
    globalSetup: ["test-int/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
