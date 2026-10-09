import { describe, expect, it } from "vitest";
import { securityHeaders } from "../src/lib/security-headers";

const csp = (env: Parameters<typeof securityHeaders>[0]): string =>
  securityHeaders(env).find(([k]) => k === "Content-Security-Policy")?.[1] ?? "";

describe("security headers", () => {
  it("never allows eval in production", () => {
    expect(csp({ NODE_ENV: "production" })).not.toContain("unsafe-eval");
    expect(csp({ NODE_ENV: "development" })).toContain("unsafe-eval");
  });

  it("lets forms redirect to the configured Keycloak origin only", () => {
    expect(
      csp({ NODE_ENV: "production", KEYCLOAK_ISSUER: "https://auth.example.test/realms/designos" }),
    ).toContain("form-action 'self' https://auth.example.test");
    expect(csp({ NODE_ENV: "production" })).toMatch(/form-action 'self'$/);
    expect(csp({ NODE_ENV: "production", KEYCLOAK_ISSUER: "not a url" })).toMatch(/form-action 'self'$/);
  });

  it("forbids framing and sets the standard hardening headers", () => {
    const h = Object.fromEntries(securityHeaders({ NODE_ENV: "production" }));
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Permissions-Policy"]).toContain("camera=()");
    expect(h["Permissions-Policy"]).toContain("geolocation=(self)"); // our own pages only, never an embedded one
  });

  it("lets only the named websites frame a page that asks for it, and nobody frame any other page", () => {
    const allowed = Object.fromEntries(
      securityHeaders({ NODE_ENV: "production" }, [
        "https://www.example.com",
        "https://shop.example.com:8443",
      ]),
    );
    expect(allowed["Content-Security-Policy"]).toContain(
      "frame-ancestors 'self' https://www.example.com https://shop.example.com:8443;",
    );
    expect(allowed["X-Frame-Options"]).toBeUndefined();
    // Anything that is not a plain origin is dropped, so a stored value can never inject a directive.
    const hostile = Object.fromEntries(
      securityHeaders({ NODE_ENV: "production" }, [
        "https://ok.example; script-src *",
        "*",
        "https://ok.example",
      ]),
    );
    expect(hostile["Content-Security-Policy"]).toContain("frame-ancestors 'self' https://ok.example;");
    expect(hostile["Content-Security-Policy"]).not.toContain("script-src *");
    const none = Object.fromEntries(
      securityHeaders({ NODE_ENV: "production" }, ["*", "javascript:alert(1)"]),
    );
    expect(none["X-Frame-Options"]).toBe("DENY");
    expect(none["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  });

  it("sends HSTS only when the public URL is https", () => {
    const names = (env: Parameters<typeof securityHeaders>[0]) => securityHeaders(env).map(([k]) => k);
    expect(names({ NODE_ENV: "production", PUBLIC_URL: "https://designos.example.test" })).toContain(
      "Strict-Transport-Security",
    );
    expect(names({ NODE_ENV: "production", PUBLIC_URL: "http://localhost:3400" })).not.toContain(
      "Strict-Transport-Security",
    );
    expect(names({ NODE_ENV: "production" })).not.toContain("Strict-Transport-Security");
  });
});
