import * as Sentry from "@sentry/node";

export interface ErrorReportingOptions {
  /** GlitchTip (Sentry protocol) DSN. Without it, reporting is a no-op. */
  dsn?: string | undefined;
  service: string;
  environment?: string;
  /** Tests inject a transport factory to capture events instead of sending them. */
  transport?: Sentry.NodeOptions["transport"];
}

let enabled = false;

/** Personal data stays out: no default PII, request bodies, cookies or authorization headers are ever attached. */
export function initErrorReporting(options: ErrorReportingOptions): boolean {
  if (!options.dsn) return false;
  Sentry.init({
    dsn: options.dsn,
    environment: options.environment ?? "development",
    release: options.service,
    defaultIntegrations: false,
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    beforeSend(event) {
      if (event.request) {
        delete event.request.cookies;
        delete event.request.headers;
        delete event.request.data;
        delete event.request.query_string;
      }
      delete event.user;
      return event;
    },
    ...(options.transport ? { transport: options.transport } : {}),
  });
  Sentry.setTag("service", options.service);
  enabled = true;
  return true;
}

export function captureError(error: unknown, context?: { requestId?: string; tenant?: string }): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (context?.requestId) scope.setTag("request_id", context.requestId);
    if (context?.tenant) scope.setTag("tenant", context.tenant);
    Sentry.captureException(error);
  });
}

export async function flushErrorReporting(timeoutMs = 2000): Promise<void> {
  if (enabled) await Sentry.flush(timeoutMs);
}

export function resetErrorReportingForTests(): void {
  enabled = false;
}
