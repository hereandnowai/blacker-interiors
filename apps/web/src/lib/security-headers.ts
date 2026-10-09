/**
 * Security headers computed per request from runtime configuration, never at build time: the image must not carry
 * deployment-specific values (the Keycloak origin differs per environment).
 */
function originOf(value: string | undefined): string {
  try {
    return value ? new URL(value).origin : "";
  } catch {
    return "";
  }
}

export function securityHeaders(
  env: {
    NODE_ENV?: string | undefined;
    KEYCLOAK_ISSUER?: string | undefined;
    PUBLIC_URL?: string | undefined;
  },
  /**
   * Websites allowed to show this page inside their own (a workspace's public enquiry form on the firm's website).
   * Empty for every other page: nothing may frame the app.
   */
  frameAncestors: readonly string[] = [],
): [string, string][] {
  const production = env.NODE_ENV === "production";
  // Next's development client evaluates strings (react-refresh, source maps); production builds never do.
  const scriptSrc = production ? "'self' 'unsafe-inline'" : "'self' 'unsafe-inline' 'unsafe-eval'";
  // Chrome applies form-action to the redirects that follow a form POST: sign-out redirects to Keycloak's end-session endpoint.
  const keycloakOrigin = originOf(env.KEYCLOAK_ISSUER);
  const formAction = keycloakOrigin ? `'self' ${keycloakOrigin}` : "'self'";
  // Six months of HSTS (ADR-0009), only where the site really is served over HTTPS: browsers ignore it on http, and sending it
  // from a plain-http local run would only add noise.
  const https = originOf(env.PUBLIC_URL).startsWith("https://");
  const hsts: [string, string][] = https
    ? [["Strict-Transport-Security", "max-age=15552000; includeSubDomains"]]
    : [];
  // X-Frame-Options can only say "nobody" or "same origin", so a page that named websites may embed leaves it out
  // and relies on frame-ancestors, which every current browser enforces.
  const embeddable = frameAncestors.filter((origin) => /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(origin));
  const framing: [string, string][] = embeddable.length > 0 ? [] : [["X-Frame-Options", "DENY"]];
  const ancestors = embeddable.length > 0 ? `'self' ${embeddable.join(" ")}` : "'none'";
  return [
    ...hsts,
    ["X-Content-Type-Options", "nosniff"],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    ...framing,
    // Geolocation is for "Use my location" when marking a site visit on the map; the browser still asks the user.
    ["Permissions-Policy", "camera=(), microphone=(), geolocation=(self), payment=()"],
    ["Cross-Origin-Opener-Policy", "same-origin"],
    [
      "Content-Security-Policy",
      `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src ${scriptSrc}; frame-ancestors ${ancestors}; base-uri 'self'; form-action ${formAction}`,
    ],
  ];
}
