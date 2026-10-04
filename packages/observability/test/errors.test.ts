/** Shape of a Sentry envelope: [headers, [itemHeaders, payload][]]. */
type Envelope = [unknown, [unknown, unknown][]];
import { afterEach, describe, expect, it } from "vitest";
import {
  captureError,
  flushErrorReporting,
  initErrorReporting,
  resetErrorReportingForTests,
} from "../src/errors.js";

const DSN = "https://publickey@glitchtip.example.test/1";

function capture() {
  const sent: Envelope[] = [];
  const transport = () => ({
    send: (envelope: Envelope) => {
      sent.push(envelope);
      return Promise.resolve({ statusCode: 200 });
    },
    flush: () => Promise.resolve(true),
  });
  return { sent, transport };
}

afterEach(() => {
  resetErrorReportingForTests();
});

describe("error reporting", () => {
  it("is a no-op without a DSN", async () => {
    expect(initErrorReporting({ service: "api" })).toBe(false);
    captureError(new Error("ignored"));
    await flushErrorReporting();
  });

  it("sends an event with only the request id and workspace tags, scrubbed of request data and user", async () => {
    const { sent, transport } = capture();
    expect(initErrorReporting({ dsn: DSN, service: "designos-api", environment: "test", transport })).toBe(
      true,
    );
    captureError(new Error("db exploded"), { requestId: "req-1", tenant: "blacker" });
    await flushErrorReporting();
    const events = sent
      .flatMap((env) => env[1].map((item) => item[1] as Record<string, unknown>))
      .filter((p) => "exception" in p);
    expect(events).toHaveLength(1);
    const event = events[0] as {
      tags?: Record<string, string>;
      user?: unknown;
      request?: unknown;
      exception: { values: { value: string }[] };
    };
    expect(event.exception.values[0]?.value).toBe("db exploded");
    expect(event.tags).toMatchObject({ service: "designos-api", request_id: "req-1", tenant: "blacker" });
    expect(event.user).toBeUndefined();
    expect(JSON.stringify(event.request ?? {})).not.toMatch(/cookie|authorization/i);
  });
});
