# DesignOS

DesignOS is a multi-tenant SaaS platform for interior design firms. It follows a zero-recurring-cost policy: only self-hosted open-source software and free-tier services. The product scope in [PRD.md](PRD.md) covers the client lifecycle from lead to design, estimate, contract, payment, procurement, execution, handover and after-sales. The signature feature turns an uploaded floor plan into an interactive design proposal and a branded design deck PDF. AI features are optional, and pricing, tax and payments never use AI. The first tenant is Blacker Interiors.

## Contents

- `apps/`: four services: `web` (Next.js app), `api` (NestJS REST API), `worker` (BullMQ background jobs) and `ai-worker` (Python; the only service that calls AI models).
- `packages/`: shared libraries, including `db` (Prisma schema and row-level-security migrations), `calc` (pure pricing and tax functions), `floorplan`, `ai`, `auth`, `i18n`, `ui` and `pdf-templates`, plus `integrations/` adapters.
- `infra/`: Docker Compose files for the two nodes, Dockerfiles, OpenTofu for Cloudflare and Oracle, Keycloak realm and theme, observability stack, systemd timers and ops scripts.
- `config/`: AI model allow-list (the only source of model IDs) and per-task AI settings.
- `docs/`: architecture decision records, runbooks, phase plans, audits, evaluations and legal notes.
- `tooling/`: repository rule guard scripts and their tests.
- `reference/`: benchmark files for output quality. PDF and image files here are git-ignored because they contain client personal data.
- `.github/`: GitHub Actions workflows and CODEOWNERS.
- `PRD.md`: product requirements. `AGENTS.md` and `CLAUDE.md`: working rules for AI coding agents.
- `package.json`, `pnpm-workspace.yaml`, `turbo.json`: workspace and task configuration.

## Tech stack

- **Languages:** TypeScript 6 (strict), Python 3.12, SQL, Bash, HCL (OpenTofu)
- **Tooling:** Node.js 24.21, pnpm 12.9, Turborepo 2.11, Vitest 5, ESLint 10, Prettier 3.9, lefthook
- **Web:** Next.js 16 (App Router), React 19, Tailwind CSS 4, next-intl, Konva (floor plan editor), Three.js (3D view)
- **API:** NestJS 12 (REST, OpenAPI via `@nestjs/swagger`), Zod 4, Pino
- **Background jobs and PDFs:** BullMQ 6 (TypeScript worker), BullMQ 3 (Python client), Playwright 1.63 with Chromium for PDF printing
- **AI worker:** Python 3.12, LangChain (`langchain-core`, `langchain-groq`, `langchain-google-genai`), Pydantic 2, uv, pytest, ruff
- **Data:** PostgreSQL 18.6 with Prisma 7.10 and row-level security, Valkey 9.1 (queues and cache), SeaweedFS 4.48 (S3-compatible storage)
- **Auth:** Keycloak 26.8 (OpenID Connect)
- **Infrastructure:** Docker Compose, cloudflared (Cloudflare Tunnel), pgBackRest, OpenTofu 1.13 with Cloudflare and Oracle providers
- **Observability:** OpenTelemetry Collector, Prometheus, Grafana, Loki, Alloy, GlitchTip
- **Other:** Tesseract.js (local OCR for redaction before any AI call), Blender (optional rendering, run as a separate program)

## Getting started

Prerequisites: Node.js 24.21 (`nvm use` reads `.nvmrc`), pnpm 12.9, Docker, Homebrew (macOS, for lefthook and gitleaks), and Python 3.12 with `uv` for `apps/ai-worker`.

```bash
npm i -g pnpm@12.9.1
pnpm install
brew install lefthook gitleaks
pnpm run hooks
```

Start the local stack:

```bash
bash infra/scripts/dev-stack.sh   # Docker: PostgreSQL, Valkey, SeaweedFS and Keycloak
bash infra/scripts/dev-run.sh     # runs migrations and seeds, then starts the API, worker and web app
bash infra/scripts/dev-run.sh stop
```

The API runs on `http://127.0.0.1:3401` and the web app on `http://localhost:3400`. Logs go to `.dev-logs/`. Set `KC_HOME` to run Keycloak natively instead of in Docker. The scripts start Docker Desktop on macOS if it is not running.

Checks:

```bash
pnpm run test
pnpm run lint
pnpm run typecheck
pnpm run guards                        # project rule checks
bash infra/scripts/dev-up.sh && pnpm run test:integration
bash infra/scripts/e2e.sh              # full stack with Playwright
cd apps/ai-worker && uv sync && uv run pytest
```

Infrastructure checks (no cloud account needed):

```bash
bash infra/scripts/validate-compose.sh
bash infra/scripts/validate-obs.sh
(cd infra/tofu/cloudflare && tofu init -backend=false && tofu validate && tofu test)
```

PDF printing needs Chromium once per machine:

```bash
pnpm --filter @designos/worker exec playwright-core install --only-shell chromium
```

Environment variables (names only):

- `apps/web/.env.example`: `PUBLIC_URL`, `API_INTERNAL_URL`, `VALKEY_URL`, `KEYCLOAK_ISSUER`, `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET`, `SESSION_SECRET`
- `infra/compose/node-a/dev.env.example`: `POSTGRES_OWNER_PASSWORD`, `POSTGRES_APP_PASSWORD`, `POSTGRES_PLATFORM_PASSWORD`, `POSTGRES_PORT`, `VALKEY_PORT`, `S3_PORT`, `PG_SHARED_BUFFERS`, `PG_MEM_LIMIT`, `KEYCLOAK_DB_PASSWORD`, `KC_COMMAND`, `KC_PORT`, `KC_BOOTSTRAP_ADMIN_USERNAME`, `KC_BOOTSTRAP_ADMIN_PASSWORD`, `PLATFORM_URL`, `AUTH_PUBLIC_URL`, `DESIGNOS_WEB_CLIENT_SECRET`, `KC_REALM_FILE`, `POSTGRES_MONITOR_PASSWORD`, `GLITCHTIP_DB_PASSWORD`, `GLITCHTIP_SECRET_KEY`, `REPLICATION_PASSWORD`, `PG_REPL_PORT`, `FILER_PORT`, `FILER_GRPC_PORT`, `REPLICATION_ALLOWED_CIDR`

Deployment examples: `infra/compose/node-a/prod.env.example`, `infra/compose/node-a/staging.env.example` and `infra/compose/node-b/node-b.env.example`.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
