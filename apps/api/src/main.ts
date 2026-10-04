import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module.js";
import { initErrorReporting, flushErrorReporting } from "@designos/observability";
import { configureApp } from "./bootstrap.js";

async function bootstrap(): Promise<void> {
  initErrorReporting({
    dsn: process.env.GLITCHTIP_DSN,
    service: "designos-api",
    environment: process.env.NODE_ENV ?? "development",
  });
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.use(helmet());
  configureApp(app);
  app.useBodyParser("json", { limit: "1mb" });
  app.enableShutdownHooks();
  process.once("SIGTERM", () => void flushErrorReporting());
  const port = Number(process.env.API_PORT ?? 3001);
  await app.listen(port, "0.0.0.0");
}

void bootstrap();
