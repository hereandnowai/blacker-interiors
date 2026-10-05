# Phase 0 plan: foundation and infrastructure

Status: approved by the owner on 2026-10-04 with changes 1 to 7 (registry, CI split, staging on demand, production email, host hardening, socket proxy policy, lefthook + pinned versions), all folded in below. Scope from PRD section 11 Phase 0 and PROMPTS.md Phase 0. No application features beyond sign-in, tenant switching and the super-admin shell.

## 1. Outcome and exit criteria

Exit criteria (PRD 11, amended by D8):
1. Tenant isolation tests pass for every business table (ADR-0001).
2. A Blacker Interiors user signs in at `designos.ruthranraghavan.com` in English, Tamil and Arabic (RTL), via Keycloak at `designos-auth.ruthranraghavan.com`, with MFA enforced for the Admin role.
3. The monthly restore test passes on Node B from pgBackRest (ADR-0008), and a PITR drill recovers a dropped table.
4. Added by this plan: failover drill promotes Node B and serves the login page through the tunnel within 1 hour, then failback; CI on the self-hosted runner is green including all rule guards from `docs/non-negotiables.md`; two seeded tenants (Blacker INR en/ta GST sq.ft; test UAE tenant AED ar/en VAT 5% metric) resolve by `/t/<slug>`.

## 2. Inputs already decided

Node A: Ubuntu 24.04.5, i9-11900 8C/16T, 31 GiB RAM, 1.9 TB NVMe single disk, GTX 1660 Ti unused, headless. Node B: Oracle Always Free A1 (account and region pending, Q2). Networking: plain WireGuard A to B; Tailscale for owner SSH only. Hostnames: `designos`, `designos-staging`, `designos-auth`, `customers` on `ruthranraghavan.com`. Keycloak single realm + Organizations. Valkey. mm with 3 decimals. Languages en, ta, ar (hi scaffolded). Secrets: sops + age, owner master key, per-node keys. Local models removed. All AI work is out of Phase 0 except the CI guards and config schema.

Placeholders used until answered: `[ORACLE_REGION]`, `[LEGAL_ENTITY]`, `[UPLOAD_MBPS]`. GitHub: `hnai-research/designos` (answered).

## 3. Memory and disk budget (Node A, 31 GiB)

| Stack | Containers | RAM limit |
|---|---|---|
| data | postgres 16, valkey, seaweedfs master/volume/filer/s3 | 6 + 1 + 1 GiB |
| auth | keycloak | 1.5 GiB |
| app | web, api, worker x2 | 3 GiB |
| obs | otel-collector, prometheus, grafana, loki, alloy, glitchtip (+postgres db shared), ntfy | 4 GiB |
| staging (on demand) | web, api, worker, postgres, valkey, keycloak (small); **stopped by default**, started by deploy jobs or the owner, stopped after tests | 4 GiB only while running |
| registry | zot (self-hosted OCI registry, WireGuard and localhost only) | 0.5 GiB |
| ci | self-hosted runner, image builds and deploys only, one job at a time, build containers `--memory=3g` | 3 GiB while building, 0.3 GiB idle |
| edge | cloudflared, docker-socket-proxy | 0.3 GiB |
| OS, page cache, headroom | | about 9 GiB steady state; staging and a build never run at the same time (deploy job stops staging before building) |

Disk: Postgres data, SeaweedFS volumes and Docker images on the single NVMe; nightly backups leave the disk (Node B + R2); SMART and disk-usage alerts at 80%. A second disk is a recommended one-time purchase, not a blocker.

## 4. Slices (each: DB > API > UI > tests, commit, conventional commit prefix)

**S0. Repo bootstrap and guards.** Repo `hnai-research/designos` created and pushed (2026-10-04); lefthook hooks, guard scripts and the `guards` workflow already committed; pnpm workspace, Turborepo, TypeScript strict configs, ESLint/Prettier, commitlint run by lefthook on `commit-msg` (no husky), gitleaks in the lefthook guards, `CODEOWNERS` (owner on `config/ai-models.allowlist.json`, `docs/model-changes.md`, `docs/non-negotiables.md`, `docs/adr/`). `tooling/` scripts: hostname grep, forbidden AI providers grep, banned AI imports (Python + TS), LangSmith lock-out, allow-list schema validation, allow-list versus last `docs/model-changes.md` entry comparison, model-id-outside-allow-list grep (including `gemini-`, `imagen-`, `veo-`), schema-freshness (no-op until Phase 3), dependency licence allow-list. GitHub Actions `ci.yml` (GitHub-hosted) running guards, lint, typecheck, unit, licence check; an `actions-minutes.yml` weekly job summing run durations against the 2,000 min/month free quota with an 80% alert issue. All frameworks and services pinned to the latest stable versions at S0 and recorded in `docs/dependencies.md` (no versions hardcoded in this plan). Files: root configs, `tooling/*`, `.github/workflows/*.yml`. Test: each guard has a fixture that makes it fail (`tooling/test-guards.sh`). Commit `chore: bootstrap monorepo and rule guards`.

**S1. Config package and self-hosted runner.** Self-hosted GitHub Actions runner on Node A, scoped to the repository `hnai-research/designos` only (never org-level): dedicated non-root user `gh-runner` with no sudo, runner installed under `/opt/gh-runner`, registered with labels `self-hosted, linux, x64, node-a`, run as a systemd service (`actions.runner.*.service` via `svc.sh install gh-runner`), memory-limited to 2 GiB through the unit's `MemoryMax`, Docker access only through `docker-socket-proxy` with a deny policy for privileged containers, host network, host PID and bind mounts outside `/srv/designos/workspace` (owner change 6, documented in ADR-0007). The registration token is fetched at run time with `gh api -X POST repos/hnai-research/designos/actions/runners/registration-token -q .token`, passed to `config.sh` through an environment variable in the same shell, never echoed, never written to a file or log, never committed; the script `infra/scripts/runner-install.sh` masks it and the token expires after one hour anyway. CI split (owner change 2): GitHub-hosted runners run guards, lint, typecheck, unit, integration against compose services, E2E (on pushes to `main` and nightly only, not every commit), OpenAPI diff, licence check and `tofu plan`; the Node A runner runs **image builds and deploys only**, one job at a time (`--concurrency 1`), build containers started with `--memory=3g`. Actions minutes are tracked weekly against the 2,000 min/month quota with an alert at 80%. Then `packages/config`: Zod env schema (`PLATFORM_BASE_DOMAIN`, `STAGING_BASE_DOMAIN`, `AUTH_HOST`, `CUSTOMER_FALLBACK_HOST`, DB URLs per role, Valkey, S3, Keycloak, OTEL, feature flags), `config/ai-models.allowlist.json` (already written with the approved 2026-10-04 list and chains) validated against `config/ai-models.allowlist.schema.json`; loader in `packages/config`. Test: invalid env fails fast; hostname depth test. Commit `feat(config): typed env and allow-list schemas`.

**S2. Node A data stack.** `infra/compose/node-a/data.yml`: Postgres (pinned in docs/dependencies.md) with roles `designos_owner`, `designos_app`, `designos_platform`, `archive_mode` on with pgBackRest hooks (repo config in S10), Valkey, SeaweedFS (master, volume, filer, S3 gateway) with bucket bootstrap, Mailpit for dev. `infra/compose/node-a/.sops.yaml`, encrypted `.env.sops` templates, `infra/scripts/age-keys.md`. Host hardening (owner change 5) in `infra/scripts/harden-node.sh`: ufw default deny inbound, allow only on `tailscale0`; unattended-upgrades; chrony; SSH key-only, no password, no root login; fail2ban installed but only armed if any public SSH ever exists (none expected). Self-hosted OCI registry (owner change 1): zot in `infra/compose/node-a/registry.yml` bound to localhost and the WireGuard address only, with htpasswd auth, garbage collection and Prometheus metrics; Node B pulls over WireGuard; nothing is pushed to GHCR. Test: `docker compose config`, smoke script connects with each role, `ufw status` shows deny-inbound, registry answers only on the two bound addresses. Commit `chore(infra): node A data stack, hardening, registry`.

**S3. Database package and tenancy.** `packages/db`: Prisma schema for `platform` (tenants, custom_hostnames, platform_users, feature_flags, quota_counters, backup_runs) and `app` core (users, memberships, roles, role_permissions, teams, audit_events, tenant_settings) with `tenant_id`, timestamps and `created_by`; SQL migrations adding RLS + FORCE + policies; `ref` schema for currencies, countries, units; tenant-scoped client with per-transaction `set_config`; ESLint rule banning bare `@prisma/client` imports outside the package; migration introspection test; generated isolation test per table; seeds: Blacker Interiors (INR, en default + ta, GST profile placeholder GSTIN, sq.ft, Asia/Kolkata, region IN) and "Test Interiors LLC" (AED, ar default + en, VAT 5%, metric, Asia/Dubai, region AE), roles and permission sets. Commit `feat(db): tenancy, RLS, RBAC tables, seeds`.

**S4. API skeleton.** `apps/api` NestJS 11: tenant middleware (Host, then `/t/<slug>`, 404 otherwise; cache in Valkey), AsyncLocalStorage context, Zod validation pipe, RBAC guard with permission strings, audit interceptor writing `audit_events` for every mutation, health and readiness endpoints, OpenAPI 3.1 generation checked into `apps/api/openapi.json` with a CI diff check, pino logging with tenant and request ids, OTEL SDK. `apps/worker` BullMQ skeleton on Valkey with a `noop` and `audit-export` job and tenant context re-establishment. Tests: PRD 12.3 host resolution (with mock hostnames), 404 on unknown host, audit event per mutation. Commit `feat(api): tenant context, RBAC, audit, openapi`.

**S5. Keycloak and sessions.** `infra/compose/node-a/auth.yml` Keycloak 26 behind the tunnel at `designos-auth`, realm export `designos` with Organizations enabled, two organisations (Blacker, Test Interiors), TOTP required for Admin and Super Admin, password policy; email through `packages/integrations/email` adapter: production SMTP via Brevo free tier (300/day) with Gmail SMTP as fallback, Mailpit dev-only (owner change 4), Keycloak pointed at the same SMTP relay; `packages/auth`: JWKS verification, permission catalogue, magic-link token service (hashed, 15 min, single use, host-bound) with tests; `apps/web` Auth.js BFF with Keycloak provider, HttpOnly session, refresh; API validates Keycloak JWTs; onboarding script creates an Organization per tenant via the admin API. Tests: login flow E2E against the compose stack; cross-tenant role grant refused. Commit `feat(auth): keycloak realm, BFF sessions, magic links`.

**S6. Web skeleton and i18n.** `apps/web` Next.js 15 App Router: route groups `(platform)`, `(portal)` placeholder, `(admin)`; Tailwind + shadcn/ui; `packages/i18n` with `messages/{en,ta,ar}.json` complete for Phase 0 screens and `hi.json` scaffolded with fallback; RTL-aware layout primitives in `packages/ui`; locale and direction from user preference then tenant default; login, tenant switcher at `/t/<slug>`, settings page showing tenant locale, currency, units, tax profile (read-only); super-admin shell with tenants list, feature flags, backup status (from `backup_runs`), audit viewer (filterable). Fonts: Noto Sans, Noto Sans Tamil, Noto Sans Arabic self-hosted. Tests: Playwright E2E sign in as Blacker in en, ta, ar and check `dir="rtl"`; axe accessibility checks on each page. Commit `feat(web): shell, i18n en/ta/ar, RTL, admin pages`.

**S7. Legal and consent scaffolding.** Tenant and platform legal texts as i18n keys with `[LEGAL_ENTITY]` from config; privacy notice pages (DPDP, GDPR, UAE PDPL placeholders reviewed by the owner later); consent record table and API (used by Phase 3 AI consent and Phase 1 marketing consent). Commit `feat(legal): notices and consent records`.

**S8. Observability.** `infra/compose/node-a/obs.yml`: otel-collector, Prometheus, Grafana (provisioned dashboards: API latency, queue depth, Postgres, replication lag, tunnel connector status, disk and SMART, quota counters), Loki + Alloy, GlitchTip with Sentry SDKs in web/api/worker, ntfy with topics for alerts; alert rules (replication lag over 5 min, backup missing, disk 80%, tunnel down, restore test failed, 5xx rate). Commit `chore(obs): metrics, logs, errors, alerts`.

**S9. Edge, DNS and staging.** `infra/tofu/cloudflare`: zone records (CNAMEs to the tunnel for `designos`, `designos-staging`, `designos-auth`, `customers`), named tunnel and ingress, Cloudflare for SaaS fallback origin, R2 bucket with guardrail lifecycle rules (abort multipart 1 day, 40-day backstop; pgBackRest owns retention), WAF managed rules, rate limiting on auth paths, cache rules for static assets; SPF, DKIM and DMARC records for `ruthranraghavan.com` (Brevo DKIM selector, `p=quarantine` moving to `reject` after two clean weeks); `infra/compose/node-a/edge.yml` cloudflared; `staging` compose project on Node A bound to the staging hostname with its own Postgres and Keycloak, stopped by default and started on demand by deploy jobs or the owner (`infra/scripts/staging.sh up|down`), stopped again after tests (owner change 3). Asset-size and caching settings parametrised by `[UPLOAD_MBPS]`. Tests: `tofu plan` in CI with a read-only token; curl through the tunnel for all four hostnames; unknown host returns 404. Commit `chore(edge): tunnel, dns, r2, staging`.

**S10. Node B and replication.** `infra/tofu/oracle`: VCN, security list (UDP 51820 only), A1 instance in `[ORACLE_REGION]`, block volume; `infra/scripts/wireguard-setup.sh`; `infra/compose/node-b/`: Postgres (pinned) hot standby via streaming replication over WireGuard with pgBackRest `restore_command` safety net, pgBackRest TLS server (repo1), SeaweedFS replica with `filer.sync` from A, uptime-kuma probing the public hostnames and the tunnel, Alloy shipping Node B metrics to Node A, standby app images pulled over WireGuard from the Node A registry and kept stopped, cloudflared installed and disabled; host hardening as Node A but ufw allows only WireGuard UDP 51820 inbound (Oracle security list mirrors it). Tests: replication lag metric visible on Node A; failing Node A Postgres write stops at B read-only. Commit `chore(infra): node B standby and replication`.

**S11. Backups and restore test.** pgBackRest on Node A with repo1 (Node B) and repo2 (R2, `aes-256-cbc`), `archive_timeout=60s`, schedules (full weekly, diff nightly, incr 6-hourly), retention; `infra/scripts/restore-test.sh` on Node B (monthly cron, first Saturday) restoring into a scratch instance, `pg_amcheck`, row-count and audit-timestamp checks, isolation smoke test, `backup_runs` row and ntfy; R2 bytes `QuotaCounter` with 8 GB alert; `docs/runbooks/restore-test.md`. Drill: drop a table on staging, PITR to one minute earlier. Commit `chore(backup): pgbackrest repos, schedules, restore test`.

**S12. Failover drill.** `infra/scripts/failover.sh` and `failback.sh` (promote, start app/auth/valkey on B, start cloudflared on B, rotate tunnel token via API to fence A, notify), `docs/runbooks/failover.md` with decision criteria and escalation; execute a timed drill against production hostnames during a planned window (expected under 15 minutes operator time) and a failback; record timings in the runbook. Commit `docs(runbook): failover drill results`.

**S13. CI/CD pipelines.** `ci.yml` on GitHub-hosted runners (guards, lint, typecheck, unit, integration against compose services, OpenAPI diff, licence check, `tofu plan`), `e2e.yml` on pushes to `main` and nightly, `deploy.yml` on the Node A runner only (build images with `--memory=3g`, push to the local zot registry, start staging, migrate, smoke test, stop staging; production on manual approval with migration step and health gate), `actions-minutes.yml` weekly quota report. Commit `chore(ci): self-hosted runner pipelines`.

**S14. Docs, audit, demo.** Fill CLAUDE.md commands; update `docs/dependencies.md` with every package actually added and its licence; zero-cost audit per PROMPTS.md; `docs/runbooks/onboarding-manual-steps.md`; demo script: sign in as Blacker in en/ta/ar, switch to the UAE tenant, show isolation test output, show backup status green, show failover timing. Commit `docs: phase 0 close-out`.

## 5. Manual steps for the owner (checklist)

Cloudflare
- [ ] Add a payment method; enable Cloudflare for SaaS on the zone; set billing notifications (email at any charge).
- [ ] Create an API token scoped to: Zone DNS edit, Cloudflare Tunnel edit, SSL and Certificates edit (for custom hostnames), R2 edit, Account settings read. Give it to me as a sops-encrypted value, never in chat.
- [ ] Create the R2 bucket `designos-backups` (or let OpenTofu do it) and confirm the lifecycle rules after S9.
- [ ] Confirm the four hostnames are acceptable: `designos`, `designos-staging`, `designos-auth`, `customers`.

Oracle Cloud
- [ ] Create or confirm the account; pick `ap-mumbai-1` or `ap-hyderabad-1` (Q2); obtain an A1.Flex 4 OCPU / 24 GB instance (retry script provided if capacity is unavailable); note the public IP.
- [ ] Open UDP 51820 in the security list (OpenTofu does it if the account allows API access; otherwise manual).

Node A
- [ ] Confirm upload bandwidth in Mbps (Q1).
- [ ] Install Docker Engine + Compose plugin, Tailscale (admin SSH only), WireGuard tools, smartmontools; create a non-root deploy user; disable password SSH. Give me access to Node A over Tailscale SSH as the deploy user (or run the scripts I provide yourself and paste the output).
- [ ] Brevo: create the free account, generate an SMTP key (sops-encrypted to me), and approve the DKIM/SPF/DMARC records I generate in S9.
- [ ] Generate the age master key (store in password manager + offline); generate per-node keys on Node A, Node B and the CI runner; send me only public keys.

GitHub
- [x] Private repo `hnai-research/designos` created (2026-10-04). Branch protection is not available on GitHub Free for private repos; lefthook + CI guards are the mitigation (docs/non-negotiables.md D).
- [ ] Nothing for the runner token: I fetch it with `gh api` when S1 starts; it is never printed, stored or committed. You only confirm the `gh-runner` user may be created on Node A.
- [ ] Run `brew install lefthook && lefthook install` on any other machine that clones the repo.

Groq and Google (no Phase 0 work, but start the clock)
- [ ] Create the single GroqCloud organisation, enable Zero Data Retention in Data Controls, send `docs/legal/groq-support-ticket.md`.
- [ ] Create the single Google AI Studio project; do not enable Cloud Billing, ever.

Other
- [ ] Provide the legal entity name, address and country (Q9) and Blacker's GSTIN, address and logo files (Q15) when available; placeholders are used until then.

## 6. Verification matrix

| Exit criterion | How verified |
|---|---|
| Isolation tests pass | `pnpm test:isolation` generates and runs one test per `app.*` table against the compose Postgres; CI gate |
| Sign-in in en/ta/ar | Playwright E2E through the tunnel on staging, then once on production; screenshots attached to the demo |
| MFA for Admin | E2E: Admin login without TOTP is blocked |
| Restore test passes | `restore-test.sh` run on Node B, `backup_runs` row with `ok`, visible on super-admin health page |
| PITR drill | Table dropped on staging, recovered to T-1 min, documented |
| Failover drill | Timed run recorded in `docs/runbooks/failover.md`; login page served from Node B through the tunnel |
| CI green on self-hosted runner | `ci.yml` run link; all rule guards present with failing fixtures proven |
| Two tenants resolve | `/t/blacker` and `/t/test-interiors` show different locale, currency, units, tax profile |
| No hardcoded hostnames | Hostname grep guard |
| Dependencies recorded | `docs/dependencies.md` diff reviewed in S14; every framework and service version pinned there |
| Registry private | Registry port answers on localhost and the WireGuard address only; public interface refused |
| Host hardening | `ufw status verbose`, `sshd -T` shows key-only, unattended-upgrades timer active, chrony synced |
| Staging off by default | After a deploy job, `docker compose ls` shows the staging project stopped |
| Actions minutes | Weekly report issue shows usage under 80% |

## 7. Out of scope for Phase 0

CRM, catalogue, quotes, PDF rendering, AI worker and providers (only CI guards and config schema), custom hostname onboarding flow (only the fallback origin and DNS), DocuSeal, ClamAV scanning (added in Phase 1 with uploads), client portal UI, Hindi translations.

## 8. Risks and mitigations

- Oracle A1 capacity unavailable: proceed with Node A slices S0 to S9 and S13; Node B slices wait; "second local machine" runbook as fallback.
- Single NVMe on Node A: backups offsite nightly; disk alerts; recommend a second disk.
- Home upload bandwidth: parametrised asset limits; Cloudflare caching for static and public assets.
- Keycloak Organizations maturity: realm export tested in CI; fallback is per-tenant groups in one realm with the same API surface.
- Prisma + RLS footgun: bare client import banned by lint; isolation tests per table.

## 10. Progress log

- 2026-10-04 **S0 done**: monorepo, guards with self-tests, CI.
- 2026-10-04 **S1 partly done**: `packages/config` (env schema, hostname rules, allow-list loader). Runner install script written; **runner not installed** (needs shell access to Node A).
- 2026-10-04 **S2 done locally**: Postgres 18.6, Valkey, SeaweedFS compose with the three database roles and smoke test; hardening script, zot registry config and compose policy check written. **Hardening and registry not yet applied on Node A.**
- 2026-10-04 **S3 done**: migrations 0001 to 0007, RLS with FORCE on every tenant table, tenant-scoped client, seeds, isolation suite (one generated test set per table, meta-test requires a fixture per table), schema drift check.
- 2026-10-04 **S4 done** except OpenTelemetry (moved to S8): API with host and path tenant resolution, default-deny guard, audit in the mutation transaction, OpenAPI 3.1; queue worker skeleton.
- 2026-10-04 **S5 done**: Keycloak 26.8 (container, realm generator, Tamil login theme), token verification, magic links, sessions, tenant provisioning with Organizations, identity functions. MFA is enforced by a conditional OTP step keyed on the `mfa-required` role and verified end to end by the browser suite.
- 2026-10-04 **S7 done**: consent records API (text versions, append-only history, audited), public draft privacy notice in en/ta/ar, dashboard consent banner.
- 2026-10-04 **S8 done in code and config**: metrics, request spans, error reporting in API and worker; Prometheus, Alertmanager, Loki, Alloy, collector, Grafana, ntfy, GlitchTip configs validated with the official checkers; 15 alert rules unit-tested; the end-to-end smoke test runs in CI because the local Docker VM (8 GB, shared) cannot host the whole stack reliably.
- 2026-10-04 **S6 done**: Next.js app (sign-in, tenant switcher, dashboard, read-only settings, audit viewer, super admin), en/ta/ar with RTL, 9 Playwright tests including axe accessibility checks.
- 2026-10-04 **S9 done in code**: container images (api, worker, web) with a build-and-run smoke test; OpenTofu Cloudflare module (tunnel and ingress, one-level DNS, for-SaaS fallback origin, R2 guardrails, SPF/DKIM/DMARC, sign-in rate limit) with 10 mocked-provider tests; `edge.yml`, `app.yml`, `staging.yml` and `staging.sh up|down|reset`. **Not applied**: needs the Cloudflare token and card.
- 2026-10-04 **S10 done in code**: Oracle OpenTofu module and A1 retry script, `wireguard-setup.sh`, Node B standby/failover compose, Postgres image with pgBackRest, replication role and slot, true lag metric, replication smoke test in CI, cross-architecture SQL guard, runbook `docs/runbooks/node-b-bringup.md`. **Not applied**: needs the Oracle account.
- 2026-10-04 **S11 done in code**: pgBackRest over TLS to Node B and encrypted to R2, systemd timers (weekly full, nightly differential, six-hourly incremental), backup bookkeeping and R2 usage alert, restore test with point-in-time recovery and a row-level-security check, runbook `docs/runbooks/restore-test.md`, and an end-to-end CI proof. **Not applied**: needs Node A and B, and the R2 token.
- 2026-10-04 **S12 done in code, drill pending hardware**: `failover.sh` (fences first, refuses unless A is down from two vantage points) and `failback.sh`, a mock Cloudflare API, a CI drill that runs both directions with real databases (including a write on B during the outage that must reach A), and `docs/runbooks/failover.md`. **The timed drill on the real pair has not happened**; the runbook's drill table is empty on purpose.
- 2026-10-04 **S13 done in code**: `deploy.yml` (plan, build on Node A with a 3 GiB cap, arm64 build on Node B, staging with public smoke test, manual production with typed confirmation), runner filter `runner-proxy.yml`, `deploy-prod.sh` with migrate, health gate and container rollback, `staging-smoke.sh`, HSTS added to the web app, arm64 and sops support in the runner installer, runbook `docs/runbooks/deploy.md`. **Not active**: needs the runners and the repository variables.
- 2026-10-04 **S14 done**: CLAUDE.md commands, zero-cost audit (`docs/audits/phase-0-zero-cost-audit.md`), demo script (`docs/demo/phase-0-demo.md`), owner checklist (`docs/runbooks/onboarding-manual-steps.md`). All automated proofs are green in CI on commit 5f80627. **Phase 0 is complete in code; it is not deployed anywhere.**
- Blocked on the owner: Node A access (S1 runner, S2 hardening and registry, S9 tunnel, S10 onward), Cloudflare API token and card (S9), Oracle account and region (S10), legal entity name (S7 text).

## 9. Approval

Reply "approved" or list changes. On approval I start at S0 and commit after each slice, stopping if any manual step blocks progress.
