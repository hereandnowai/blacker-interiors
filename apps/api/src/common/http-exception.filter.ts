import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { captureError } from "@designos/observability";
import type { Response } from "express";
import { requestContext } from "../tenancy/tenant-context.js";

interface ErrorBody {
  code?: string;
  message?: string;
  details?: unknown;
}

/** One error shape for every failure: { error: { code, message, details?, requestId } }. Internals never leak. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger("Errors");

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId = requestContext.get()?.requestId;
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();
      const body: ErrorBody = typeof raw === "string" ? { message: raw } : raw;
      res.status(status).json({
        error: {
          code: body.code ?? defaultCode(status),
          message: typeof body.message === "string" ? body.message : exception.message,
          ...(body.details !== undefined ? { details: body.details } : {}),
          requestId,
        },
      });
      return;
    }
    this.log.error({ err: exception, requestId }, "Unhandled exception");
    captureError(exception, {
      ...(requestId ? { requestId } : {}),
      ...(requestContext.get()?.tenant ? { tenant: requestContext.get()?.tenant?.slug ?? "" } : {}),
    });
    res
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json({ error: { code: "internal_error", message: "Internal server error", requestId } });
  }
}

function defaultCode(status: number): string {
  switch (status) {
    case 400:
      return "bad_request";
    case 401:
      return "unauthenticated";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 429:
      return "rate_limited";
    default:
      return "error";
  }
}
