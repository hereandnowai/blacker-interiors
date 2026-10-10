import type { NextConfig } from "next";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const config: NextConfig = {
  reactStrictMode: true,
  // The repo's own CLAUDE.md and docs/non-negotiables.md govern agent behaviour; skip Next's generated AGENTS.md/CLAUDE.md.
  agentRules: false,
  poweredByHeader: false,
  output: "standalone",
  // Monorepo: trace dependencies from the repository root so workspace packages end up in the standalone bundle.
  outputFileTracingRoot: join(dirname(fileURLToPath(import.meta.url)), "../.."),
  transpilePackages: [
    "@designos/auth",
    "@designos/calc",
    "@designos/i18n",
    "@designos/ui",
    "@designos/config",
  ],
  // A CSV import is sent through a server action; the file may be 1 MB, which is the default limit for the whole request.
  experimental: { authInterrupts: true, serverActions: { bodySizeLimit: "2mb" } },
  // Shared workspace packages are plain TypeScript with NodeNext-style `.js` import specifiers. Webpack maps them to the
  // `.ts` sources; Turbopack has no equivalent yet, so the app builds with webpack (`next dev --webpack`).
  webpack(webpackConfig: { resolve: { extensionAlias?: Record<string, string[]> } }) {
    webpackConfig.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"] };
    return webpackConfig;
  },
};

export default withNextIntl(config);
