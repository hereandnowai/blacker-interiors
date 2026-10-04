import { Controller, ForbiddenException, Get, Inject, Req, Res } from "@nestjs/common";
import type { Env } from "@designos/config";
import { isMetricsRequestAllowed, type Metrics } from "@designos/observability";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { Public } from "../auth/access.js";
import { ENV, METRICS } from "../tokens.js";

/** Prometheus scrape target. Not part of the public API surface: excluded from OpenAPI and gated by token or network. */
@ApiExcludeController()
@Controller()
export class MetricsController {
  constructor(
    @Inject(METRICS) private readonly metrics: Metrics,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Get("metrics")
  async scrape(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const allowed = isMetricsRequestAllowed({
      token: this.env.METRICS_TOKEN,
      authorization: req.header("authorization"),
      remoteAddress: req.socket.remoteAddress,
    });
    if (!allowed) throw new ForbiddenException({ code: "forbidden", message: "Forbidden" });
    // Set only on success so that error responses keep the JSON content type of the common error shape.
    res.setHeader("Content-Type", this.metrics.contentType);
    res.setHeader("Cache-Control", "no-store");
    return this.metrics.render();
  }
}
