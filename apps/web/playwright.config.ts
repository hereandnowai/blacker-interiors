import { defineConfig, devices } from "@playwright/test";

/** The stack (Postgres, Valkey, Keycloak, API, web) is started by infra/scripts/e2e.sh; tests only drive the browser. */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3400",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // The 3D view of a plan needs WebGL. A CI machine has no graphics card, and Chromium no longer falls back
        // to drawing in software unless it is told that it may.
        launchOptions: { args: ["--enable-unsafe-swiftshader"] },
      },
    },
  ],
});
