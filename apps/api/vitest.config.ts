import { defineConfig } from "vitest/config";
// Unit tests only. HTTP behaviour is covered by the integration suite (vitest.int.config.ts).
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
