import { describe, expect, it } from "vitest";
import { createMetrics, isMetricsRequestAllowed, isPrivateAddress } from "../src/metrics.js";

type Finish = () => void;
const fakeRes = (statusCode: number) => {
  const listeners: Finish[] = [];
  return {
    statusCode,
    on: (_e: "finish", l: Finish) => listeners.push(l),
    finish: () => {
      listeners.forEach((l) => {
        l();
      });
    },
  };
};

describe("http metrics", () => {
  it("counts requests by method, route template and status class, without tenant or path detail", async () => {
    const m = createMetrics({ prefix: "t_" });
    const mw = m.middleware();
    const hit = (method: string, status: number, route?: string) => {
      const res = fakeRes(status);
      mw(
        { method, url: "/t/blacker/settings/theme.color?x=1", route: route ? { path: route } : undefined },
        res,
        () => undefined,
      );
      res.finish();
    };
    hit("PUT", 200, "/settings/:key");
    hit("PUT", 200, "/settings/:key");
    hit("GET", 404);
    hit("GET", 503, "/readyz");
    const text = await m.render();
    expect(text).toContain('t_http_requests_total{method="PUT",route="/settings/:key",status_class="2xx"} 2');
    expect(text).toContain('t_http_requests_total{method="GET",route="unmatched",status_class="4xx"} 1');
    expect(text).toContain('status_class="5xx"');
    expect(text).toContain("t_http_request_duration_seconds_bucket");
    expect(text).not.toContain("blacker");
    expect(text).not.toContain("theme.color");
    expect(text).toContain("t_process_cpu_user_seconds_total"); // default process metrics, prefixed
    expect(m.contentType).toContain("text/plain");
  });

  it("skips ignored paths such as probes and the metrics endpoint", async () => {
    const m = createMetrics({ prefix: "u_", ignorePaths: ["/healthz", "/metrics"] });
    const mw = m.middleware();
    let nexted = 0;
    for (const path of ["/healthz", "/metrics"]) {
      const res = fakeRes(200);
      mw({ method: "GET", url: `${path}?a=1`, path }, res, () => {
        nexted += 1;
      });
      res.finish();
    }
    expect(nexted).toBe(2);
    expect(await m.render()).not.toContain("u_http_requests_total{");
  });
});

describe("private address detection", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.9",
    "172.31.255.1",
    "192.168.1.9",
    "169.254.1.1",
    "::1",
    "::ffff:10.0.0.5",
    "fd12:3456::1",
    "fe80::1",
    "localhost",
  ])("treats %s as private", (a) => {
    expect(isPrivateAddress(a)).toBe(true);
  });
  it.each([
    undefined,
    "",
    "8.8.8.8",
    "172.32.0.1",
    "172.15.0.1",
    "192.169.0.1",
    "2001:db8::1",
    "::ffff:8.8.8.8",
  ])("treats %j as public", (a) => {
    expect(isPrivateAddress(a)).toBe(false);
  });
});

describe("metrics endpoint access", () => {
  it("with a token requires exactly that bearer token", () => {
    const ok = { token: "s3cret-token", authorization: "Bearer s3cret-token", remoteAddress: "8.8.8.8" };
    expect(isMetricsRequestAllowed(ok)).toBe(true);
    expect(isMetricsRequestAllowed({ ...ok, authorization: "Bearer s3cret-tokeX" })).toBe(false);
    expect(isMetricsRequestAllowed({ ...ok, authorization: "Bearer short" })).toBe(false);
    expect(isMetricsRequestAllowed({ ...ok, authorization: "s3cret-token" })).toBe(false);
    expect(isMetricsRequestAllowed({ ...ok, authorization: undefined })).toBe(false);
    expect(isMetricsRequestAllowed({ ...ok, remoteAddress: "127.0.0.1", authorization: undefined })).toBe(
      false,
    ); // token set: network position is not enough
  });
  it("without a token only private addresses may scrape", () => {
    expect(
      isMetricsRequestAllowed({ token: undefined, authorization: undefined, remoteAddress: "10.0.0.8" }),
    ).toBe(true);
    expect(
      isMetricsRequestAllowed({ token: undefined, authorization: undefined, remoteAddress: "203.0.113.5" }),
    ).toBe(false);
    expect(isMetricsRequestAllowed({ token: "", authorization: undefined, remoteAddress: "127.0.0.1" })).toBe(
      true,
    );
  });
});
