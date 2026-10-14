# CLAUDE.md

## Source of truth
- Product requirements: `PRD.md`. Reference artefacts: `reference/`.
- Architecture decisions: `docs/adr/NNNN-title.md`. Runbooks: `docs/runbooks/`.
- Never invent requirements. If something is unclear or missing, list the question and stop.

## Working rules
- Start every phase in plan mode. Write `docs/plans/phase-N.md` and wait for approval before coding.
- Small vertical slices (DB > API > UI > tests). Commit after each slice.
- Typecheck, lint and tests must pass before every commit.
- Conventional commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`).
- Update docs and this file when commands or conventions change.

## Auto lint and commit hook (Claude Code)
- `.claude/settings.json` registers a PostToolUse hook on `Edit|Write|MultiEdit` that runs `.claude/hooks/lint-and-commit.sh` after every file change.
- It acts only on `*.ts, *.tsx, *.js, *.mjs, *.cjs` (eslint + `prettier --check`) and `*.sh` (`bash -n`, plus shellcheck if installed). Docs, SQL, config and `.claude/` files are never auto-committed.
- Lint passes: it commits only that file (`git commit -- <path>`) as `chore: update <path>` (`test:` for test files), so other staged work is never swept in. Local commit only; it never pushes.
- Lint fails or lefthook rejects the commit (guards, prettier, commitlint): nothing is committed and the error comes back to Claude (exit 2). Fix it and edit again. `--no-verify` is never used.
- Skipped: gitignored files, `.env*`, `*.sops.*`, keys, `reference/`. Set `CLAUDE_AUTOCOMMIT=off` to lint without committing.
- These are checkpoint commits. The hook runs lint and prettier only, so typecheck and tests must still pass before a slice is considered done and before pushing. Replace the checkpoint commits with a proper conventional commit (squash) per slice if the history gets noisy.

## Zero recurring cost (PRD 4.5)
- Only self-hosted open-source software or free tiers. Never add a paid service as a hard dependency. For AI the rule is stricter: Groq and Google AI Studio free tiers only (see AI section).
- Before adding any dependency or service, record its licence in `docs/dependencies.md`. Reject non-commercial licences (e.g. FLUX.1 dev). AGPL services run unmodified as separate containers. The licence guard (`tooling/check-licences.sh`) checks every workspace package, transitive ones included; a package it refuses is removed or reviewed, never waved through.
- Every external service goes through an adapter in `packages/integrations/*` or `packages/ai` with a mock and a self-hosted or manual fallback. So far: `maps` (tiles), `email` (SMTP relay with a fallback mailbox), `push` (web push). Each is off by default (`MAP_TILES_PROVIDER`, `EMAIL_PROVIDER`, `PUSH_PROVIDER`) and uses its mock in development and tests.
- Every free-tier quota is metered in `QuotaCounter`, capped per tenant, and alerted at 80%.
- Paid adapters, if ever written, are disabled by default behind a feature flag.

## AI (PRD section 7)
- NON-NEGOTIABLE: AI providers are strictly the Groq free tier and the Google AI Studio free tier (one platform account each). No local models (PRD Q32, decided by the owner on 2026-10-10). No OpenRouter (free or paid), no paid AI service, no other cloud AI provider, ever. Never create extra accounts to multiply quotas. See ADR-0011.
- Google AI Studio is never called for tenants or end users in the EEA, Switzerland or the UK (tenant region + `CF-IPCountry`); they get Groq-only or manual.
- Consent before first AI use, disclosing free-tier data use; decline means manual mode. Before any cloud call: user crops to the plan area, local Tesseract OCR + regex redaction blurs personal text only (names, phones, emails, street addresses, ID numbers) and keeps plan information; staff may adjust; low confidence goes to staff review, never to the cloud.
- Google AI Studio only for authenticated tenant staff; visitors and client-portal users get Groq-only or manual. Pilot: AI enabled for Blacker only until Groq confirms commercial use in writing (`tenant.aiEnabled`).
- One shared quota pool per provider, per-tenant caps, fair-share queueing, file-hash cache, 80% alerts. Tenants may add their own free Groq / AI Studio keys (encrypted at rest).
- AI is a bundled subscription feature: no AI cost pass-through, no overage packs, no margin accounting.
- All AI calls are queued jobs executed only by `apps/ai-worker` through LangChain (see AI framework). No direct provider calls anywhere else.
- Never use AI for pricing, BOQ, tax, validation or payment schedules.
- Model IDs, provider order and caps come from config, not code.
- Every AI feature must work with AI policy set to "off" (manual path).
- Cache AI results by file hash. Label AI images "Concept visual".

## AI framework (PRD 7.7, ADR-0012)
- RULE 2 (NON-NEGOTIABLE): From Google AI Studio, only Gemma 4 models may be used, and only the model I approve. Currently approved: gemma-4-26b-a4b-it. No Gemini, Imagen or Veo models, ever. A CI check fails on any model ID outside the allow-list.
- RULE 3 (NON-NEGOTIABLE): Model changes require owner approval. Scope: every AI model ID in the project (Groq and Google AI Studio). Never add, remove, rename, replace or re-order model IDs in config, code, prompts, tests or docs without the owner's explicit written approval in the current session. Never call an unapproved model for any purpose, including evals, spikes or tests. When a new model appears or an approved model is deprecated, change nothing: write `docs/model-proposals/YYYY-MM-DD-<model>.md` (what changed, why, impact, eval plan, rollback) and stop. After approval, record it in `docs/model-changes.md`, then implement. `config/ai-models.allowlist.json` is the single source of truth; CI fails if it differs from the last entry in `docs/model-changes.md` or if any model ID in the repo is outside it; CODEOWNERS on both files; the router never auto-discovers or auto-switches models; the hourly model-list check only alerts.
- NON-NEGOTIABLE RULE 4 (see docs/non-negotiables.md for Rules 1 to 4): LangChain (Python) is the only AI framework. Every model call, prompt template, output parser, fallback and retry goes through LangChain in `apps/ai-worker` (Python 3.12). No direct `groq` or `google-genai` SDK calls; no LlamaIndex, Vercel AI SDK, Genkit, Haystack or any other AI framework. Web stack (Next.js, NestJS) unchanged.
- Packages: `langchain-core`, `langchain-groq`, `langchain-google-genai` (v4+). Exact versions pinned; licences in `docs/dependencies.md`.
- NestJS and the TypeScript worker never call models; `apps/ai-worker` consumes the `ai` queue (BullMQ Python client) and writes results and `AiJob`/`AiUsage` through the API.
- LangGraph and LangChain agents (`create_agent`) are not used in v1; adding them needs the owner's approval. LangSmith is forbidden: force `LANGSMITH_TRACING=false`; trace via a custom callback handler to OpenTelemetry.
- Approved models (docs/model-changes.md): Groq `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`; Google AI Studio `gemma-4-26b-a4b-it`. No cloud image model. Prompts in `packages/ai/prompts/*.v1` via `ChatPromptTemplate`; prompt version on every `AiJob`. Parse with `JsonOutputParser` on the fenced block, then Pydantic; `with_structured_output` only behind a flag after a passing spike. One repair pass (`floorplan-repair.v1`), then fall back. Images as base64 content blocks, never the Files API.
- AI output schemas are JSON Schema in `packages/floorplan`; Zod and Pydantic are generated from them by `packages/floorplan/scripts/generate.mjs` (Zod into `packages/floorplan/src/generated`, Pydantic into `apps/ai-worker/src/designos_ai_worker/generated`; both committed and checked by the schema freshness guard), never hand-written.
- A floor plan's picture reaches AI only as its covered copy: a reading (`app.plan_readings`) is covered first by the worker job `plan-redact` with `packages/integrations/redact` (Tesseract on our own machine, plain rules), a person looks whenever that step is unsure, and the Python worker can fetch nothing but the covered copy (`GET /internal/ai/jobs/:id/picture`). Rooms that AI read make a plan with status `ai_unverified` until a person verifies it.
- CI fails on `groq`, `google.genai`, `google.generativeai`, `openai`, `anthropic`, `llama_index` or other AI SDK imports outside LangChain integration packages, and on any LangSmith tracing variable.

## Domains (PRD section 5)
- No hostname is hardcoded. Use `PLATFORM_BASE_DOMAIN`, `CUSTOMER_FALLBACK_HOST`, `STAGING_BASE_DOMAIN` from config.
- Hostnames are one subdomain level deep only.
- Tenant resolution: custom hostname first, then `/t/<slug>` path on the platform domain.

## Code conventions
- TypeScript strict. No `any` without a comment explaining why.
- Validate external input with Zod (or DTO validators in NestJS).
- Every business table has `tenant_id`, `created_at`, `updated_at`, `created_by`; enforce Postgres RLS; add an isolation test per table.
- Money: integer minor units + ISO currency code; no floats. Pricing and tax logic only in `packages/calc` as pure functions.
- Lengths in millimetres with 3 decimals (Postgres `numeric(14,3)`, never float); convert at display only.
- No hardcoded UI strings; i18n keys for en, ta, ar (complete) and hi (scaffolded, English fallback); every layout works in RTL.
- Every mutation writes an audit event.
- Long work (PDF, AI, imports, notifications) runs in the worker, never in request handlers.
- Lists ordered by creation time page by the exact time text from the database (`packages/db/src/paging.ts`), never by a JavaScript date: rows saved in the same instant would be skipped.
- Secrets never in git; encrypted with sops + age where they must be committed.
- Rule guards run locally via lefthook (pre-commit, pre-push) and in CI (`guards` workflow); GitHub Free cannot enforce branch protection on this private repo, so never bypass hooks (`--no-verify` is forbidden).
- Accessibility: semantic HTML, keyboard navigation, WCAG 2.2 AA.

## Infrastructure
- Node A (Ubuntu 24.04, i9-11900, 31 GiB RAM, 1.9 TB NVMe, primary) and Node B (Oracle Always Free, replica/failover), Docker Compose per node. Node A to Node B over plain WireGuard; Tailscale only for the owner's admin SSH.
- Hostnames: `designos`, `designos-staging`, `designos-auth` (Keycloak), `customers` (for-SaaS fallback origin), all on the base domain from config.
- Secrets: sops + age; master key held by the owner, one decryption key per node.
- Public traffic only via Cloudflare Tunnel; no open inbound ports.
- Backups with pgBackRest to Node B + encrypted copy to R2; restore test must stay green.
- Failover is a script in `docs/runbooks/failover.md`, tested each phase.

## Testing
- Unit: Vitest (TypeScript), pytest (`apps/ai-worker`). E2E: Playwright. OpenAPI spec checked in CI.
- Coverage above 90% for `packages/calc`, `packages/floorplan`, `packages/ai`, `apps/ai-worker`.
- Fixtures: `packages/calc/test/fixtures/blacker-216-4.ts` (PRD 12.1); AI router and domain tests per PRD 12.2 and 12.3.

## Commands
- Hooks (required on every clone): `brew install lefthook gitleaks && lefthook install`; guards: `bash tooling/run-guards.sh`
- Install: `nvm use` (Node 24.21.0), `npm i -g pnpm@12.9.1`, `pnpm install`, `pnpm run hooks`
- Dev stack: `bash infra/scripts/dev-stack.sh` (Docker, Postgres, Valkey, Keycloak; set `KC_HOME` to run Keycloak natively), then `bash infra/scripts/dev-run.sh` (API on 3401, worker, web on 3400; `dev-run.sh stop` to stop)
- End to end: `bash infra/scripts/e2e.sh` (whole stack + Playwright in one process tree; `WEB_MODE=start` for a production build)
- Integration tests: `bash infra/scripts/dev-up.sh && pnpm run test:integration`
- Test: `pnpm run test`; guards `pnpm run guards`; guard self-tests `pnpm run test:guards`; E2E `pnpm run test:e2e` (main and nightly in CI)
- Lint/typecheck: `pnpm run lint`, `pnpm run typecheck`, `pnpm run format:check`
  - Every workspace package lints itself (`"lint": "eslint ."`); the root pass only covers files outside `apps/` and `packages/`. A new package without a `lint` script is not linted at all, so always add one.
- Floor plan schema: edit `packages/floorplan/schema/*.schema.json`, then `pnpm --filter @designos/floorplan run generate` (never edit `src/generated/`; the guard `check-schema-freshness` fails on drift)
- DB migrate/seed: `DATABASE_URL_OWNER=... pnpm --filter @designos/db run migrate`, then `pnpm --filter @designos/db run seed`; schema drift check `pnpm --filter @designos/db run schema:check`
- Infrastructure checks (no cloud account needed): `bash infra/scripts/validate-compose.sh`, `bash infra/scripts/validate-obs.sh`, `bash infra/scripts/test-wireguard-config.sh`, `bash infra/scripts/test-systemd-units.sh`, and in `infra/tofu/cloudflare` or `infra/tofu/oracle`: `tofu init -backend=false && tofu validate && tofu test`
- PDFs (ADR-0003): the worker prints with Playwright's Chromium. Once per machine: `pnpm --filter @designos/worker exec playwright-core install --only-shell chromium`; then `pnpm --filter @designos/worker exec tsx src/pdf-selftest.ts` proves the real start-up path can print (English and Arabic).
- AI worker (Python 3.12, `uv`; ADR-0012): `cd apps/ai-worker && uv sync && uv run pytest && uv run ruff check . && uv run ruff format --check .` (coverage bar 90%). Model IDs are read from `config/ai-models.allowlist.json` by `designos_ai_worker.allowlist` and are never written in Python. The first checks against the approved models and how to run them again: `docs/evals/spikes.md`. Start it: `uv run python -m designos_ai_worker.main` (needs `API_INTERNAL_URL`, `PUBLIC_URL`, `VALKEY_URL`, `AI_WORKER_TOKEN`, and a provider key); prove an installation without calling a model: `uv run python -m designos_ai_worker.selftest`. Switching AI on: `docs/runbooks/ai.md`.
- Prompts are files in `packages/ai/prompts/<name>.v<N>` (format in `packages/ai/README.md`); a new wording is a new file with the next number. The API asks AI only through `AiJobs.ask` (`apps/api/src/ai/ai-jobs.service.ts`); the worker talks to the API only through `/internal/ai`.
- Renders (ADR-0013): off unless `RENDER_PROVIDER=blender` and `BLENDER_BIN` are set; `docs/runbooks/renders.md`. Real Blender on a machine that has it: `BLENDER_BIN=<path> pnpm --filter @designos/worker exec vitest run --config vitest.int.config.ts test-int/design-render.test.ts` and `BLENDER_BIN=<path> pnpm --filter @designos/worker exec tsx src/render-selftest.ts`.
- Proof scripts (Docker; CI runs all of them): `bash infra/scripts/replication-smoke.sh`, `backup-smoke.sh`, `failover-drill-smoke.sh`, `obs-smoke.sh`, `images-smoke.sh`
- CI on our own machine: the self-hosted runner on Node A (`docs/runbooks/ci-runner.md`; install `bash ~/designos/runner-install.sh` on Node A, from `infra/scripts/runner-install.sh`). The repository variable `CI_RUNNER=self` sends `ci.yml` there; the jobs that need Docker (compose, replication, failover drill, Postgres image, images) and `e2e.yml`/`obs.yml` then run only by hand on GitHub's machines (Run workflow, tick "hosted"). Without Docker the integration job uses `tooling/ci-native-services.sh start|stop` (PostgreSQL, Valkey, SeaweedFS as plain processes on ports clear of the live stack; it points `KEYCLOAK_URL` at nothing so the Keycloak tests can never reach the live Keycloak) and `tooling/ci-chromium.sh` (the PDF browser over IPv4). Settings a test reads must be listed in `passThroughEnv` of `test:integration` in `turbo.json`, or turbo drops them.
- CI minutes are a free-tier quota: on a feature branch the infrastructure proofs run only when a push touches `infra/`, `.github/`, `tooling/` or the pgBackRest line of `docs/dependencies.md`; they always run on `main` and on pull requests. E2E on a feature branch is manual: `gh workflow run e2e.yml --ref <branch>`. Batch work into few pushes.
- Switching on e-mail and web push (owner's accounts and keys): `docs/runbooks/email.md`, `docs/runbooks/web-push.md`
- The public plan page (`/start/<slug>`: a visitor's plan or typed rooms, an "Indicative" deck with a price range, a lead): `docs/runbooks/plan-page.md`. Its range is `indicativeBudget` in `packages/calc` on the workspace's own rates; never AI.
- Backup / restore test: `infra/scripts/backup-run.sh <full|diff|incr>` (timers installed by `install-backup-timers.sh a`), `infra/scripts/restore-test.sh` (monthly on Node B); runbook `docs/runbooks/restore-test.md`
- Failover drill: `infra/scripts/failover.sh` on Node B, `infra/scripts/failback.sh --wipe-node-a-data` on Node A; runbook `docs/runbooks/failover.md`; rehearsal `bash infra/scripts/failover-drill-smoke.sh`
- Staging (off by default): `infra/scripts/staging.sh up|down|reset|url|status`; deploys: `docs/runbooks/deploy.md`
- Bring-up order for the real hardware: `docs/runbooks/onboarding-manual-steps.md`

## Definition of done
Works for 2 tenants with different locale, currency and tax profile; works with AI policy "off"; tests pass; audit events written; i18n keys added (en, ta, ar; hi scaffolded); no hardcoded hostnames; dependencies and licences recorded; docs and demo steps updated.

## Project memory

@.claude/memory/session-state.md
@.claude/memory/decisions.md
@.claude/memory/architecture.md
@.claude/memory/gotchas.md
