import "reflect-metadata";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NestFactory } from "@nestjs/core";

// Dummy settings: generating the document never connects to a database or Valkey.
Object.assign(process.env, {
  NODE_ENV: "test",
  PLATFORM_BASE_DOMAIN: "example.test",
  DATABASE_URL_APP: "postgresql://x:x@127.0.0.1:1/x",
  DATABASE_URL_PLATFORM: "postgresql://x:x@127.0.0.1:1/x",
  VALKEY_URL: "redis://127.0.0.1:1",
  S3_ENDPOINT: "http://127.0.0.1:1",
  S3_BUCKET: "x",
  S3_ACCESS_KEY_ID: "x",
  S3_SECRET_ACCESS_KEY: "x",
  LOG_LEVEL: "silent",
});

const target = fileURLToPath(new URL("../openapi.json", import.meta.url));
const { AppModule } = await import("../src/app.module.js");
const { buildOpenApi } = await import("../src/openapi.js");

const app = await NestFactory.create(AppModule, { logger: false });
const next = `${JSON.stringify(buildOpenApi(app), null, 2)}\n`;
await app.close();

if (process.argv.includes("--check")) {
  const current = readFileSync(target, "utf8");
  if (current !== next) {
    console.error("apps/api/openapi.json is out of date. Run: pnpm --filter @designos/api run openapi");
    process.exit(1);
  }
  console.log("openapi.json is up to date");
  process.exit(0);
}
writeFileSync(target, next);
console.log(`wrote ${target}`);
process.exit(0);
