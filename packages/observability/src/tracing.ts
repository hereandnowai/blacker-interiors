import { SpanKind, SpanStatusCode, trace, type Tracer } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, SimpleSpanProcessor, type SpanExporter } from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from "@opentelemetry/semantic-conventions";
import type { HttpRequestLike, HttpResponseLike } from "./metrics.js";

export interface TracingOptions {
  serviceName: string;
  serviceVersion?: string;
  /** OTLP/HTTP base URL of the collector (http://otel-collector:4318). Without it no spans leave the process. */
  endpoint?: string | undefined;
  /** Tests inject an in-memory exporter; spans are then processed synchronously. */
  exporter?: SpanExporter;
}

export interface Tracing {
  tracer: Tracer;
  shutdown(): Promise<void>;
}

/**
 * Manual instrumentation on purpose: ESM loader hooks for auto-instrumentation are fragile, and request spans plus a few
 * explicit spans give the traces this project needs. Spans carry the route template and status, never bodies or tokens.
 */
export function initTracing(options: TracingOptions): Tracing {
  const exporter =
    options.exporter ??
    (options.endpoint
      ? new OTLPTraceExporter({ url: `${options.endpoint.replace(/\/$/, "")}/v1/traces` })
      : undefined);
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: options.serviceName,
      [ATTR_SERVICE_VERSION]: options.serviceVersion ?? "0.0.0",
    }),
    spanProcessors: exporter
      ? [options.exporter ? new SimpleSpanProcessor(exporter) : new BatchSpanProcessor(exporter)]
      : [],
  });
  return {
    tracer: provider.getTracer(options.serviceName),
    shutdown: () => provider.shutdown(),
  };
}

/** Server span per request. `tenant` is the workspace slug only; it is a business identifier, not personal data. */
export function requestSpanMiddleware(tracer: Tracer, ignorePaths: readonly string[] = []) {
  const ignore = new Set(ignorePaths);
  return (
    req: HttpRequestLike & { headers?: Record<string, string | string[] | undefined> },
    res: HttpResponseLike,
    next: () => void,
  ): void => {
    const path = req.path ?? req.url.split("?")[0] ?? "";
    if (ignore.has(path)) {
      next();
      return;
    }
    const span = tracer.startSpan(`${req.method} request`, {
      kind: SpanKind.SERVER,
      attributes: { "http.request.method": req.method },
    });
    const requestId = req.headers?.["x-request-id"];
    if (typeof requestId === "string") span.setAttribute("designos.request_id", requestId);
    res.on("finish", () => {
      const route = typeof req.route?.path === "string" ? req.route.path : "unmatched";
      span.updateName(`${req.method} ${route}`);
      span.setAttribute("http.route", route);
      span.setAttribute("http.response.status_code", res.statusCode);
      if (res.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
    });
    next();
  };
}

/** Run a unit of work inside a named span, recording failures. Used for worker jobs. */
export async function withSpan<T>(
  tracer: Tracer,
  name: string,
  attributes: Record<string, string | number>,
  fn: () => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn();
    } catch (err) {
      span.recordException(err instanceof Error ? err : new Error(String(err)));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw err;
    } finally {
      span.end();
    }
  });
}

export { trace };
