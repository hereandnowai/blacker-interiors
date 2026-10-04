import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import type { Db } from "@designos/db";
import { ApiTags } from "@nestjs/swagger";
import type { Redis } from "ioredis";
import { Public } from "../auth/access.js";
import { DB, VALKEY } from "../tokens.js";

@ApiTags("health")
@Controller()
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  @Public()
  @Get("healthz")
  live(): { status: "ok" } {
    return { status: "ok" };
  }

  @Public()
  @Get("readyz")
  async ready(): Promise<{ status: "ready"; checks: Record<string, "ok"> }> {
    const checks: Record<string, "ok" | "fail"> = { database: "fail", valkey: "fail" };
    try {
      if (await this.db.ping()) checks.database = "ok";
    } catch {
      // reported below
    }
    try {
      const pong: string = await this.valkey.ping();
      if (pong === "PONG") checks.valkey = "ok";
    } catch {
      // reported below
    }
    if (Object.values(checks).some((v) => v !== "ok")) {
      throw new ServiceUnavailableException({
        code: "not_ready",
        message: "Dependency check failed",
        details: checks,
      });
    }
    return { status: "ready", checks: checks as Record<string, "ok"> };
  }
}
