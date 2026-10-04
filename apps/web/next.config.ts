import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// Next's development client evaluates strings (react-refresh, source maps); production builds never do, so eval stays banned there.
const scriptSrc =
  process.env.NODE_ENV === "production" ? "'self' 'unsafe-inline'" : "'self' 'unsafe-inline' 'unsafe-eval'";

// Chrome applies form-action to the redirects that follow a form POST. Sign-out redirects to Keycloak's end-session
// endpoint, so that origin (from configuration, never hardcoded) must be allowed.
const keycloakOrigin = process.env.KEYCLOAK_ISSUER ? new URL(process.env.KEYCLOAK_ISSUER).origin : "";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Tightened with nonces when the first third-party-free pages are stable; frame-ancestors is already strict.
  {
    key: "Content-Security-Policy",
    value: `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src ${scriptSrc}; frame-ancestors 'none'; base-uri 'self'; form-action 'self' ${keycloakOrigin}`,
  },
];

const config: NextConfig = {
  reactStrictMode: true,
  // The repo's own CLAUDE.md and docs/non-negotiables.md govern agent behaviour; skip Next's generated AGENTS.md/CLAUDE.md.
  agentRules: false,
  poweredByHeader: false,
  output: "standalone",
  transpilePackages: ["@designos/auth", "@designos/i18n", "@designos/ui", "@designos/config"],
  experimental: { authInterrupts: true },
  // Shared workspace packages are plain TypeScript with NodeNext-style `.js` import specifiers. Webpack maps them to the
  // `.ts` sources; Turbopack has no equivalent yet, so the app builds with webpack (`next dev --webpack`).
  webpack(webpackConfig: { resolve: { extensionAlias?: Record<string, string[]> } }) {
    webpackConfig.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"] };
    return webpackConfig;
  },
  headers() {
    return Promise.resolve([{ source: "/:path*", headers: securityHeaders }]);
  },
};

export default withNextIntl(config);
