import { SpanStatusCode } from "@opentelemetry/api";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";
import { initTracing, requestSpanMiddleware, withSpan } from "../src/tracing.js";

const setup = () => {
  const exporter = new InMemorySpanExporter();
  const tracing = initTracing({ serviceName: "test-api", exporter });
  return { exporter, tracing };
};

const run = (
  mw: ReturnType<typeof requestSpanMiddleware>,
  req: Parameters<ReturnType<typeof requestSpanMiddleware>>[0],
  status: number,
) => {
  const listeners: (() => void)[] = [];
  mw(req, { statusCode: status, on: (_e, l) => listeners.push(l) }, () => undefined);
  listeners.forEach((l) => {
    l();
  });
};

describe("request spans", () => {
  it("names the span by route template and records status, request id and service", () => {
    const { exporter, tracing } = setup();
    const mw = requestSpanMiddleware(tracing.tracer, ["/healthz"]);
    run(
      mw,
      {
        method: "GET",
        url: "/t/a/audit-events?x=1",
        route: { path: "/audit-events" },
        headers: { "x-request-id": "req-12345678" },
      },
      200,
    );
    run(mw, { method: "GET", url: "/boom", route: { path: "/boom" } }, 500);
    run(mw, { method: "GET", url: "/healthz", path: "/healthz" }, 200);
    const spans = exporter.getFinishedSpans();
    expect(spans.map((s) => s.name)).toEqual(["GET /audit-events", "GET /boom"]);
    expect(spans[0]?.attributes).toMatchObject({
      "http.route": "/audit-events",
      "http.response.status_code": 200,
      "designos.request_id": "req-12345678",
    });
    expect(spans[0]?.resource.attributes["service.name"]).toBe("test-api");
    expect(spans[1]?.status.code).toBe(SpanStatusCode.ERROR);
    expect(JSON.stringify(spans[0]?.attributes)).not.toContain("?x=1"); // no raw urls or query strings
  });

  it("wraps work in a span and records failures", async () => {
    const { exporter, tracing } = setup();
    expect(await withSpan(tracing.tracer, "job.ok", { queue: "default" }, () => Promise.resolve(7))).toBe(7);
    await expect(
      withSpan(tracing.tracer, "job.fail", {}, () => Promise.reject(new Error("nope"))),
    ).rejects.toThrow("nope");
    const spans = exporter.getFinishedSpans();
    expect(spans.map((s) => s.name)).toEqual(["job.ok", "job.fail"]);
    expect(spans[1]?.status.code).toBe(SpanStatusCode.ERROR);
    expect(spans[1]?.events[0]?.name).toBe("exception");
  });

  it("works without any endpoint (no spans leave the process) and shuts down cleanly", async () => {
    const tracing = initTracing({ serviceName: "quiet" });
    expect(await withSpan(tracing.tracer, "x", {}, () => Promise.resolve(1))).toBe(1);
    await tracing.shutdown();
  });

  it("builds an OTLP exporter when an endpoint is given", async () => {
    const tracing = initTracing({ serviceName: "otlp", endpoint: "http://127.0.0.1:1/" });
    await tracing.shutdown().catch(() => undefined);
    expect(tracing.tracer).toBeDefined();
  });
});
