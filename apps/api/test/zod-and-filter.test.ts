import { BadRequestException, ForbiddenException, Logger } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AllExceptionsFilter } from "../src/common/http-exception.filter.js";
import { ZodValidationPipe } from "../src/common/zod.js";
import { requestContext } from "../src/tenancy/tenant-context.js";

describe("ZodValidationPipe", () => {
  const pipe = new ZodValidationPipe(z.object({ n: z.number().int() }).strict());
  it("returns parsed data", () => {
    expect(pipe.transform({ n: 3 })).toEqual({ n: 3 });
  });
  it("throws a 400 with field paths", () => {
    try {
      pipe.transform({ n: "x", extra: 1 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const body = (e as BadRequestException).getResponse() as { code: string; details: { path: string }[] };
      expect(body.code).toBe("validation_failed");
      expect(body.details.length).toBeGreaterThan(0);
    }
  });
});

describe("AllExceptionsFilter", () => {
  Logger.overrideLogger(false); // the unexpected-error case logs by design
  const run = (exception: unknown) => {
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as never;
    requestContext.run({ requestId: "req-1" }, () => {
      new AllExceptionsFilter().catch(exception, host);
    });
    return { status, json };
  };
  it("maps HttpExceptions to the common error shape", () => {
    const { status, json } = run(
      new ForbiddenException({ code: "missing_permission", message: "nope", details: { missing: ["x"] } }),
    );
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({
      error: { code: "missing_permission", message: "nope", details: { missing: ["x"] }, requestId: "req-1" },
    });
  });
  it("hides internals for unexpected errors", () => {
    const { status, json } = run(new Error("secret db password"));
    expect(status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(json.mock.calls)).not.toContain("secret");
  });
});
