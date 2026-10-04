# Repository structure (proposed at kickoff)

```
designos/
  apps/
    web/            Next.js 15 App Router. Route groups: (platform) staff app at PLATFORM_BASE_DOMAIN,
                    (portal) client portal + public deck pages served on tenant custom hostnames and /t/<slug>,
                    (admin) super admin. Host-based tenant middleware. next-intl, Tailwind, shadcn/ui.
    api/            NestJS 11, REST + OpenAPI 3.1, Zod DTOs, tenant context via AsyncLocalStorage.
    worker/         BullMQ workers (TypeScript): pdf, notifications, imports, backups-check, hostname-poll. Never calls models.
    ai-worker/      Python 3.12 + LangChain only (ADR-0012). Consumes the `ai` queue (BullMQ Python client), one runnable
                    per task with fallbacks/retry, metering callback to OpenTelemetry, writes AiJob/AiUsage via the API.
                    pyproject.toml + uv.lock (exact pins), src/, tests/ (pytest), eval/ (harness).
    widget/         Vite + Preact, < 30 kB embed script for the self-serve generator (see justification).
  packages/
    db/             Prisma schema, SQL migrations (RLS policies, triggers), tenant-scoped client, seeds.
    calc/           Pure money/tax/measurement/validation engine. No I/O. 90%+ coverage.
    floorplan/      schema/*.schema.json (source of truth), generated/zod/*.ts and generated/pydantic/*.py (CI-generated),
                    geometry (area, extrusion, snapping), DXF import.
    ai/             TypeScript side only: job contracts, enqueue client, TS mocks, prompts/<task>.v<N> (loaded by ai-worker).
    integrations/   Adapters: email, captcha, storage (S3), esign (DocuSeal), cloudflare (custom hostnames),
                    calendar, leadforms, push, maps. Each with a mock and a fallback.
    pdf-templates/  React server components for quote, invoice, deck, contract; fonts; print CSS.
    ui/             Shared shadcn-based components, RTL-safe primitives.
    i18n/           messages/{en,ta,hi,ar}.json, number/date/words formatters, locale registry.
    config/         Zod-validated env schema (PLATFORM_BASE_DOMAIN, CUSTOMER_FALLBACK_HOST, ...), feature flags,
                    ai-models.allowlist.json + .schema.json (the only source of model IDs and chain order; Rule 3).
    auth/           Keycloak OIDC helpers, JWT verification, magic-link token service, RBAC permission catalogue.
    testing/        Fixtures (blacker-216-4.ts), test tenants, provider scripts, Playwright helpers.
  infra/
    compose/node-a/ docker-compose.*.yml split: edge, app, data, auth, obs, ai, ci  + .env.sops
    compose/node-b/ postgres-standby, pgbackrest, seaweedfs-replica, uptime-kuma, cloudflared (disabled), standby app
    tofu/           OpenTofu: Cloudflare zone records, tunnel, for-SaaS fallback origin, R2 bucket; Oracle VCN + instance
    scripts/        failover.sh, failback.sh, restore-test.sh, wireguard-setup.sh, runner-install.sh
  docs/
    adr/            0001-tenancy ... 0009-custom-hostnames
    runbooks/       failover.md, restore-test.md, onboarding-manual-steps.md
    plans/          phase-N.md
    evals/          spikes.md (Gemma thinking param, Groq params, structured output), eval run reports
    dependencies.md
    non-negotiables.md   Rules 1 to 4 and standing constraints with enforcement
    model-changes.md     append-only approval log; CI compares its last entry with the allow-list (Rule 3)
    model-proposals/     YYYY-MM-DD-<model>.md proposals awaiting owner approval (Rule 3)
    legal/               groq-support-ticket.md and future notices
    repo-structure.md
    open-questions.md
  tooling/          eslint-config, tsconfig, prettier, commitlint, ruff config, forbidden-ai-providers.txt,
                    banned-ai-imports check (Python + TS), langsmith-lockout check, schema-freshness check
  .github/workflows/ ci.yml (lint, typecheck, test, openapi check, hostname grep), deploy.yml (self-hosted runner)
  turbo.json  pnpm-workspace.yaml  package.json  CLAUDE.md  PRD.md
```

Why the portal is a route group in `apps/web` and the widget is a separate app: the portal shares the design system, i18n and auth plumbing with the staff app, and host-based routing in one Next.js middleware is simpler to secure and deploy on a single node. The embed widget must load on third-party sites in a few kilobytes without the Next runtime, so it is a separate Vite/Preact bundle served from the tenant's custom hostname and talking to the API via CORS scoped to that hostname.

---
