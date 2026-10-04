# Claude Code prompts (paste one per session)

## Kickoff (first session)
```
Read PRD.md, CLAUDE.md and every file in reference/ (open the PDFs and image and study them closely).

Then:
1. Summarise the product in 10 lines so I can confirm you understood it.
2. List any decision or assumption in PRD section 1 you disagree with, and why.
3. List every open question that blocks Phase 0 or Phase 1.
4. Propose the repo structure and write ADRs for: tenancy (RLS + hostname resolution), auth (Keycloak), PDF rendering (Playwright), money/tax engine, FloorPlan JSON schema, AI provider router, two-node topology with Cloudflare Tunnel and failover, backups (pgBackRest), custom hostnames (Cloudflare for SaaS).
5. Produce docs/dependencies.md listing every planned dependency with its licence and confirm all are free for commercial use.

Do not write application code yet. Stop and wait for my answers.
```

## Phase 0: Foundation and infrastructure
```
Implement PRD Phase 0. Plan first in docs/plans/phase-0.md and wait for approval.
Scope: monorepo, Docker Compose for Node A and Node B, Postgres + RLS, Redis, SeaweedFS, Keycloak, tenant model with hostname/path resolution, RBAC, i18n (en/ta/hi/ar) with RTL, audit log, OpenTelemetry + Grafana/Prometheus/Loki/GlitchTip, Cloudflare Tunnel config for designos.ruthranraghavan.com and designos-staging.ruthranraghavan.com, pgBackRest backups to Node B and R2, restore test, failover runbook script, GitHub Actions with self-hosted runner.
Seed tenant "Blacker Interiors" (INR, en/ta, GST, sq.ft) and a test UAE tenant (AED, ar/en, VAT 5%, metric).
Exit criteria: PRD section 11 Phase 0.
Give me a step-by-step checklist for anything I must do by hand (Cloudflare dashboard, Oracle account, DNS).
```

## Phase 1: CRM, clients, projects
```
Implement PRD Phase 1 (M1, M2, basic M15). Plan first in docs/plans/phase-1.md and wait for approval.
Include: configurable pipeline, assignment rules, follow-up reminders, duplicate detection, activities, lead to client/project conversion, email via the adapter (Brevo/Resend free tier with Gmail SMTP fallback, mock in dev), web push, wa.me click-to-chat links with templates.
E2E test: create lead, schedule site visit, convert to project.
```

## Phase 2: Catalog, estimation, quote PDF
```
Implement PRD Phase 2 (M7, M8). Plan first in docs/plans/phase-2.md and wait for approval.
Build packages/calc test-first with the fixtures in PRD 12.1, including the UAE re-pricing case.
Quote PDF must match the structure and quality of reference/sample-quote.pdf, use tenant branding, and render correctly in Arabic RTL.
The seeded Blacker quote must raise every warning listed in PRD 12.1.
```

## Phase 3: AI router, floor plan, design studio, deck, client portal, custom hostnames
```
Implement PRD Phase 3 (M3 to M6, PRD sections 5, 7, 8). Plan first in docs/plans/phase-3.md and wait for approval.
Order:
1. packages/ai router with capability flags, fallback, circuit breaker, quotas, caching, mocks (PRD 7.4, 7.5, tests in 12.2).
2. Providers: Groq (qwen/qwen3.8-27b, openai/gpt-oss-120b), Google AI Studio (gemma-4-26b-a4b-it), self-hosted (Ollama/vLLM, ComfyUI) behind config flags.
3. FloorPlan schema, manual mode (editor + room form), AI mode, verification step.
4. Style and room configuration, auto BOQ draft.
5. Deck templates and PDF, share links with view tracking.
6. Client portal and self-serve widget.
7. Custom hostname onboarding via Cloudflare API (PRD section 5), tests in 12.3.
Benchmark: process reference/floor-plan.jpeg in both modes and generate a deck comparable to reference/design-views.pdf.
```

## Phase 4 to 6
```
Implement PRD Phase [4|5|6]. Plan first in docs/plans/phase-[N].md and wait for approval. Follow the CLAUDE.md definition of done and run the zero-cost audit at the end.
```

## Zero-cost audit (run at the end of every phase)
```
Audit the repo against PRD 4.5 and CLAUDE.md:
1. List every dependency and external service added this phase with its licence and cost.
2. Flag anything paid, non-commercial, or without a fallback.
3. Show current free-tier quota usage and caps.
4. Grep for hardcoded hostnames and direct AI provider calls outside packages/ai.
Fix what you can; list what needs my decision.
```

## Resume prompt (any new session)
```
Read CLAUDE.md, PRD.md, the latest docs/plans/phase-N.md and git log -20. Tell me where we are, what is next, and any blockers. Then continue.
```