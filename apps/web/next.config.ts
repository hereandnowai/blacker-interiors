import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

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
};

export default withNextIntl(config);
