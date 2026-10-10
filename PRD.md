# PRD: Interior Design Business Platform (working name: DesignOS)

## 0. Context
- First customer (tenant): Blacker Interiors, Chennai, India (proprietor K. Kulasekaran).
- Goal: an international, enterprise-grade platform for interior design firms covering the full lifecycle: lead > design > estimate > contract > payment > procurement > execution > handover > after-sales.
- Signature feature: a floor plan is uploaded, the app builds an interactive design proposal, and both firm staff and the firm's prospects can generate and download a branded design deck PDF.
- Zero recurring cost: the platform uses only self-hosted open-source software and free-tier services (section 4.5).
- Reference files in `reference/`: `sample-quote.pdf` (real estimate), `design-views.pdf` (real design deck), `floor-plan.jpeg`. They are the benchmark for output quality and calculations.

## 1. Decisions and assumptions
### Decided
- D1. Multi-tenant SaaS from day one. Blacker is tenant #1. Tenants can white-label (logo, colours, custom domain, templates).
- D2. Zero recurring cost policy (section 4.5).
- D3. Hosting: owner's Ubuntu server (Node A, primary) + Oracle Cloud Always Free ARM VM (Node B, replica/backup/failover). Public access only through Cloudflare Tunnel. Cloudflare free plan for DNS, SSL, CDN, WAF, DDoS.
- D4. Domains: platform on `ruthranraghavan.com` subdomains; tenants on their own subdomain via Cloudflare for SaaS (section 5).
- D5. AI-optional: every AI feature has a manual path, and the core app (pricing, tax, BOQ, payments) never uses AI (section 7).
- D6. Floor plan reading and concept visuals: manual mode for staff; AI mode for staff and end users. Hybrid verification (decided 2026-10-04): a prospect confirms the AI-read room list in a simple form and receives an instant deck watermarked "Indicative, subject to site measurement" with prices shown as ranges only. Staff verification in the editor is mandatory before any firm deck, BOQ or quote.
- D7. Launch markets: India and UAE (decided 2026-10-04). Architecture stays global; other tax regimes ship as beta until fixtures exist.
- D8. Languages at launch: English, Tamil and Arabic (RTL) complete; Hindi later (keys scaffolded, English fallback).
- D9. Lengths stored as millimetres with 3 decimals (Postgres `numeric`, never float). Valkey replaces Redis.

### Assumptions (resolved 2026-10-04)
- A1. Superseded by D7.
- A2. Superseded by D8.
- A3. Node A has an NVIDIA GTX 1660 Ti (6 GB). It is not used for AI: the owner decided on 2026-10-10 that there are no local models (docs/open-questions.md Q32).

## 2. Roles and personas
Internal (tenant staff): Owner/Admin, Sales Manager, Sales Executive, Designer, Estimator, Project Manager, Site Supervisor, Procurement, Accounts.
External: Client, Vendor/Subcontractor, Public Visitor (prospect using the self-serve generator).
Platform: Super Admin, Support Agent (read-only, audited, time-boxed access).
- RBAC with permission sets, custom roles per tenant, record-level rules.

## 3. Architecture and stack (open source only)
- Monorepo: pnpm + Turborepo.
- `apps/web`: Next.js (App Router), TypeScript strict, Tailwind, shadcn/ui, next-intl, TanStack Query.
- `apps/api`: NestJS, REST + OpenAPI 3.1.
- `apps/worker`: BullMQ workers in TypeScript (PDF, notifications, imports, backups checks, hostname polling). Never calls AI models.
- `apps/ai-worker`: Python 3.12 service, the only place that calls AI models. LangChain Python is the only AI framework (Rule 4, ADR-0012): `langchain-core`, `langchain-groq`, `langchain-google-genai` (v4+, consolidated `google-genai` SDK), exact versions pinned. Consumes the `ai` queue from Valkey with the BullMQ Python client; writes results and `AiJob`/`AiUsage` records through the NestJS API. NestJS never calls models. LangGraph and LangChain agents are not used in v1 (owner approval required). LangSmith is forbidden; tracing goes through a custom callback handler to OpenTelemetry.
- Client portal and embeddable self-serve widget (route group in `web` or separate app; justify in plan).
- `packages/`: `db` (Prisma + PostgreSQL), `calc` (pricing/tax engine), `floorplan` (JSON Schema source of truth + generated Zod and Pydantic + geometry), `ai` (job contracts, versioned prompt files `prompts/*.v1`, enqueue client, TS mocks; no model calls), `integrations` (adapters), `pdf-templates`, `ui`, `i18n`, `config` (including `config/ai-models.allowlist.json`).
- Data: PostgreSQL (version pinned in `docs/dependencies.md`, 18.x at S0) with Row-Level Security; Valkey (BullMQ, cache, token buckets); SeaweedFS (S3 API) for files; Postgres full-text search (Meilisearch optional).
- PDF: Playwright (headless Chromium) in the worker.
- Floor plan editor: Konva (2D). 3D view: Three.js.
- Auth: Keycloak (OIDC, SAML SSO, MFA); magic links for clients.
- E-signature: DocuSeal (self-hosted).
- Observability: OpenTelemetry, Prometheus, Grafana, Loki, GlitchTip.
- Deployment: Docker Compose per node, cloudflared (Cloudflare Tunnel), OpenTofu for Cloudflare/Oracle config, GitHub Actions with a self-hosted runner on Node A.
- Local models: none. The owner closed Q32 on 2026-10-10 (docs/open-questions.md): no Mac-local Ollama during build/pilot and no Stable Diffusion 1.5 via diffusers on Node A for images. The cloud chains in 7.3 are complete on their own. No other AI provider is permitted (4.5).

### 3.1 Topology
- Node A (Ubuntu, primary): all app services, Postgres primary, Valkey, SeaweedFS, workers, self-hosted OCI registry. No local models (Q32).
- Node B (Oracle Always Free): Postgres streaming replica, standby app containers, backup target, external uptime checks of Node A.
- Backups: pgBackRest continuous WAL archiving + nightly full backup to Node B; encrypted copy to Cloudflare R2 free tier; SeaweedFS replication to Node B. Monthly automated restore test.
- Failover: scripted runbook promotes the Node B replica and starts cloudflared on Node B. Node B's tunnel connector stays stopped in normal operation.

## 4. Cross-cutting requirements
### 4.1 Multi-tenancy
- `tenant_id` on every business table, enforced by Postgres RLS and tested.
- Tenant resolved from hostname (custom domain) or path (`/t/<slug>` on the platform domain).
- Tenant settings: branding, base currency, locale, units, tax profile, numbering, working calendar, templates, custom hostname, AI policy.

### 4.2 Internationalisation
- Locales: language, date/number format, first day of week, RTL.
- Amount in words: Indian (lakh, crore), international (million, billion), Arabic.
- Currency: ISO 4217, integer minor units; support 0 and 3 decimal currencies (JPY, KWD, BHD, OMR). FX rate stored on the quote at issue (rate entered by staff or fetched from a free public source).
- Units: store millimetres with 3 decimals (`numeric(14,3)`, exact for ft/in inputs); display ft-in, ft decimal, m, cm, mm; areas in sq.ft or sq.m.
- Tax engine (own rules in `packages/calc`, no paid tax service): India GST (CGST+SGST vs IGST, HSN/SAC), UAE VAT 5%, Saudi VAT 15%, UK VAT 20%, EU VAT, US sales tax with tenant-entered rates. Tax-inclusive and exclusive pricing. E-invoicing formats (India IRN, ZATCA) as export files in later phases.
- Time zones: store UTC, display per user.

### 4.3 Security and compliance
- OWASP ASVS Level 2, TLS everywhere, encryption at rest for backups, secrets in environment files outside git (sops + age for encrypted secrets in repo).
- Immutable audit log for create/update/delete/approve/export/login.
- GDPR, India DPDP Act 2023, UAE PDPL: consent records, data export, erasure, retention policies.
- Signed, expiring share links; rate limiting; captcha (self-hosted, e.g. ALTCHA or Cloudflare Turnstile free); ClamAV scan on uploads.

### 4.4 Quality targets (free infrastructure)
- Availability target 99.5% per month; RPO 5 minutes; RTO 1 hour (scripted failover to Node B).
- p95 API latency under 300 ms for reads; deck PDF async, under 60 s for 30 pages.
- WCAG 2.2 AA; mobile PWA with offline mode for site team.
- Coverage above 90% for `calc`, `floorplan`, `ai` (TypeScript package) and `apps/ai-worker` (Python).
- A contractual SLA tier later runs on a tenant-funded VPS; nothing in the code may assume the free topology.

### 4.5 Zero recurring cost policy
- Allowed: self-hosted open-source software; free tiers with documented limits.
- Every free external service sits behind an adapter with a self-hosted or manual fallback. The app must keep working when a free tier changes or disappears.
- Every free-tier quota is metered, capped per tenant, and alerted at 80%.
- No paid SDK or service as a hard dependency. Paid adapters (card gateways, WhatsApp Business API, SMS) may be added later, disabled by default, enabled only with the tenant's own account at the tenant's cost.
- Licences: no non-commercial licences (FLUX.1 dev is excluded). AGPL services (Grafana, DocuSeal, etc.) run unmodified as separate containers; any modification must be published.
- Accepted fixed costs: domain renewal (already owned), electricity, one-time hardware.
- **Non-negotiable AI provider rule (ADR-0011):** cloud AI providers are strictly the Groq free tier and the Google AI Studio free tier. No OpenRouter (free or paid), no paid AI service, no other cloud AI provider, ever. There are no local models (Q32, decided 2026-10-10). One platform account per provider: never create multiple accounts to multiply quotas. Tenants may add their own free Groq and AI Studio keys. AI is a bundled subscription feature with no cost pass-through.
- **RULE 2 (NON-NEGOTIABLE): From Google AI Studio, only Gemma 4 models may be used, and only the model I approve. Currently approved: gemma-4-26b-a4b-it. No Gemini, Imagen or Veo models, ever. A CI check fails on any model ID outside the allow-list.**
- **RULE 3 (NON-NEGOTIABLE): Model changes require owner approval.** Scope: every AI model ID in the project (Groq and Google AI Studio). (1) Never add, remove, rename, replace or re-order model IDs in config, code, prompts, tests or docs without the owner's explicit written approval in the current session. (2) Never call an unapproved model for any purpose, including evals, spikes or tests. (3) When a new model appears (e.g. Gemma 5) or an approved model is deprecated, change nothing; write a proposal in `docs/model-proposals/YYYY-MM-DD-<model>.md` (what changed, why, impact, eval plan, rollback) and stop. (4) After approval, record it in `docs/model-changes.md` (date, change, approved by Ruthran Raghavan, proposal link), then implement. Enforcement: `config/ai-models.allowlist.json` is the single source of truth; CI fails if it differs from the last entry in `docs/model-changes.md` or if any model ID in the repo is outside it; CODEOWNERS on both files; the runtime router never auto-discovers or auto-switches models, and the hourly model-list check only alerts.

## 5. Domains and hostnames
Cloudflare Universal SSL covers the apex and one subdomain level only. Every hostname stays one level deep.

| Purpose | Hostname |
|---|---|
| Platform, staff login, super admin | `designos.ruthranraghavan.com` |
| Tenant workspace (default) | `designos.ruthranraghavan.com/t/<slug>` |
| Fallback origin for tenant custom domains | `customers.ruthranraghavan.com` |
| Identity provider (Keycloak) | `designos-auth.ruthranraghavan.com` |
| Staging | `designos-staging.ruthranraghavan.com` |
| Blacker client portal, decks, self-serve generator (production) | `design.blackerinteriors.com` |

- Tenant custom domains via Cloudflare for SaaS custom hostnames (100 free, $0.10 each after).
- Admin onboarding flow: tenant enters hostname > app creates custom hostname via Cloudflare API > shows CNAME (`design` > `customers.ruthranraghavan.com`) and TXT verification records > polls status (pending, active) > activates.
- Base domains come from config; no hostname is hardcoded.
- Email: send as `noreply@ruthranraghavan.com` with Reply-To set to the tenant; switch to tenant domain once SPF/DKIM are verified. DMARC on all sending domains.
- Self-serve widget: embed script on the tenant website, served from the tenant custom hostname.

## 6. Modules

### M1. CRM and lead management
- Capture: website forms, embeddable widget, self-serve generator, Meta/Google lead-form webhooks, email, walk-in, referral, CSV import, WhatsApp click-to-chat logging.
- Configurable pipeline (New, Contacted, Site Visit Scheduled, Site Visit Done, Design Shared, Quote Sent, Negotiation, Won, Lost) with lost reasons.
- Assignment rules, SLA timers, follow-up reminders, duplicate detection, activities (calls, notes, meetings, site visits with map location), lead scoring, source ROI.

### M2. Clients and projects
- Client (individual or company), contacts, properties.
- Project: address, configuration, areas, budget band, style preferences, scope, status, team, unified timeline.

### M3. Floor plan intake (section 8)

### M4. Design studio
- Style library (Modern, Contemporary, Minimal, Scandinavian, Industrial, Indian Contemporary, Traditional, Luxury, Arabic/Majlis), palettes, material boards.
- Room-by-room configuration: modules, finishes, lighting, ceiling, flooring, walls.
- Visuals per room: designer uploads, moodboards, AI concept visuals; a furnished 3D view of the plan, pictures taken from it, and photo-like renders of it made with Blender on our own server (added 2026-10-10, ADR-0013).
- Design versions with internal review before client release.

### M5. Design deck generator (section 8)

### M6. Client portal
- Magic-link login; projects, decks, quotes, invoices, schedule, site photos.
- Interactive design: per-room style options with live price impact, pinned comments on visuals, per-room approval.
- Download deck/quote PDFs, e-sign, pay (UPI QR / bank transfer details).

### M7. Catalog and rate card
- Modules, materials (BWP/BWR/MR ply), finishes, hardware, accessories, services (civil, electrical, plumbing, painting, false ceiling), appliances.
- Pricing: per area, per running length, per unit, lump sum, formula.
- Price lists per region/currency with validity; cost vs sell; margin rules; tags for validation.

### M8. Estimation and quotation
- Build from floor plan + design selections, templates, or manually.
- Line types: measured (W, H, D; area = W x H default, override with marker), count, running length, lump sum, formula.
- Room sections, subtotals, discounts with approval thresholds, taxes, rounding, amount in words.
- Payment schedule templates (e.g. 60/30/10) linked to milestones.
- Versioning with diff, approval workflow, expiry, convert to contract.
- Validation warnings: area mismatch, zero amounts, numbering gaps/order, term conflicts with included items, plan/quote reference mismatch, low margin.
- Materials/specifications table; terms templates by section.

### M9. Contracts and e-signature
- Templates with merge fields, clause library, DocuSeal adapter (self-hosted) with audit trail, change orders updating contract value.
- Note in UI: simple electronic signatures; documents needing Aadhaar eSign or qualified signatures are signed outside the app and uploaded.

### M10. Billing and payments
- Milestone invoices, proforma, tax invoices, receipts, credit notes, retention.
- Collection without paid gateways: UPI QR on invoices (India), bank transfer details (international), manual "mark as paid" with proof upload, reconciliation by reference number.
- Card gateway adapters (Razorpay, Stripe) optional, disabled by default, tenant's own account.
- Reminders, ageing, multi-currency, accounting export (CSV, Tally XML).
- AI is a bundled subscription feature: no AI usage charges, no cost pass-through, no overage packs (ADR-0011). Tenant subscription invoices carry the plan fee only.

### M11. Procurement and inventory
- Vendors, price lists, RFQs, POs with approvals, GRN, partial deliveries, returns, stock per warehouse/site, material requirement from approved BOQ.

### M12. Production
- BOM and cut list from modular items, production stages (cutting, edge banding, assembly, QC, dispatch), dispatch triggering payment milestone.

### M13. Project execution
- Gantt schedule with dependencies and templates, baseline vs actual.
- Tasks, checklists, daily site logs with photos/video (offline PWA), labour attendance, inspections, snag list, change requests, issues, client visit bookings, handover pack.

### M14. After-sales
- Service tickets, warranty, AMC, NPS/review collection, referral programme.

### M15. Communication and notifications
- Email via free-tier transactional provider (Brevo or Resend) with Gmail SMTP fallback for low volume.
- Web push (VAPID), in-app notifications.
- WhatsApp: `wa.me` click-to-chat links with pre-filled templated messages, sent by staff; activity logged.
- Templates per tenant in multiple languages; user preferences.

### M16. Documents
- Project document store, version history, access control, watermarking on shared files.

### M17. Analytics
- Pipeline, conversion by source, win rate, deal size, designer utilisation, project margin (estimated vs actual), cash flow, overdue payments, delays, free-tier quota usage. CSV/XLSX export.

### M18. Administration
- Tenant onboarding wizard, branding, custom hostname setup, users/roles, templates, numbering, workflows, AI policy, integrations, API keys, webhooks, audit viewer, import/export.
- Tenant admin AI settings: AI policy (`on`, `groq_only`, `off`; there is no `local_only`, Q32), tenant region (drives the EEA/CH/UK rule), optional own Groq and AI Studio keys (entry, rotation, removal), usage versus allowance view, consent text preview.
- Super admin: tenants, tenant subscription invoicing (platform owner bills tenants via M10 features), usage metering, feature flags, system health, backup status.
- Super admin AI: allowances per plan (capacity rationing only), hard caps, usage-and-quota dashboard (shared pool versus provider limits, per-tenant usage, cache hit rate, tenants on own keys, regional exclusions), provider health and model availability, eval results and chain order, per-provider kill switch.

## 7. AI
### 7.1 Principles
- AI-optional: every AI feature has a manual equivalent; the app is fully usable with AI switched off.
- Never used for pricing, BOQ calculation, tax, validation warnings or payment schedules.
- All AI calls run as queued jobs: enqueued via `packages/ai`, executed only by `apps/ai-worker` through LangChain (Rule 4, 7.7, ADR-0012). No direct provider SDK calls anywhere.
- Providers are strictly Groq free tier and Google AI Studio free tier (no local models, Q32). No paid AI service, ever (4.5, ADR-0011).
- Google AI Studio is never called for tenants or end users in the EEA, Switzerland or the UK; consent is required before any free-tier provider sees user content (7.6).

### 7.2 AI types used
| Type | v1 | Used for |
|---|---|---|
| Vision + structured JSON | Yes | Floor plan reading, upload moderation |
| Text generation | Yes | Deck copy, translations, lead summaries, follow-up drafts |
| Image generation | No cloud provider (Rule 2 bans Gemini, Imagen, Veo) | Concept visuals come from designer uploads and catalog moodboards; Node A SD 1.5 is not used (Q32: no local models) |
| Tool calling | Later | In-app assistant |
| Embeddings | Later | Catalog search, similar past quotes (keyword search; local bge-m3 + pgvector is not used, Q32) |

### 7.3 Model routing
Cloud chains (the only cloud providers permitted):

| Task | Primary | Fallback 1 | Fallback 2 | Final |
|---|---|---|---|---|
| Floor plan reading | Groq `qwen/qwen3.8-27b` (vision + JSON schema) | Google AI Studio `gemma-4-26b-a4b-it` | n/a | Manual: "staff will complete your plan" |
| Text tasks | Groq `openai/gpt-oss-120b` | Groq `qwen/qwen3.8-27b` | Google AI Studio `gemma-4-26b-a4b-it` | Feature hidden |
| Moderation | Groq `qwen/qwen3.8-27b` | Google AI Studio `gemma-4-26b-a4b-it` | n/a | Hold for staff review |
| Room visuals and moodboards | No cloud model (Rule 2) | n/a | n/a | Designer uploads / catalog moodboards (Node A SD 1.5 is not used, Q32) |

- There are no local models (Q32, decided 2026-10-10): no Mac-local step sits in any chain, and Node A Stable Diffusion 1.5 is not used for images.
- Audience rule: Google AI Studio (`gemma-4-26b-a4b-it`) is used only for jobs initiated by authenticated tenant staff. Public visitors (self-serve generator) and client-portal users (homeowners) get the Groq steps only, then manual / feature hidden / staff review.
- Regional rule: for tenants, staff or visitors in the EEA, Switzerland or the UK the Google AI Studio steps are removed from every chain; those users get Groq-only chains (floor plan, text, moderation) or the manual path (images). Until a legal review of the Groq DPA, EEA/CH/UK tenants get manual mode entirely.
- Pilot rule: until Groq confirms free-tier commercial use in writing (Q33), AI features are enabled for tenant Blacker Interiors only; every other tenant gets manual mode (`tenant.aiEnabled` default false, super-admin controlled).
- Consent rule: a user or tenant who declines the free-tier data-use disclosure gets the manual path for every task.
- Model IDs come only from `config/ai-models.allowlist.json` (Rule 3). Approved allow-list (docs/model-changes.md, 2026-10-04): Groq `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`; Google AI Studio `gemma-4-26b-a4b-it`. Chain order per task is config matching the table above. The hourly model-list check only alerts; it never switches models.

### 7.4 Provider router
- Implemented in `apps/ai-worker` with LangChain: one runnable per task built with `.with_fallbacks()` in the approved order and `.with_retry()` for transient errors; a model registry with capability flags (`vision`, `text`, `jsonSchema`, `tools`, `imageGen`) loaded from the allow-list.
- Router selects by task and tenant AI policy; falls back on error, timeout or HTTP 429; quotas, per-tenant caps, region rules, circuit breaker and file-hash cache sit in the worker around the chain; a LangChain callback handler records tokens (`usage_metadata`), latency, provider, model, prompt version and outcome per call.
- Startup and hourly check of each provider's model list; alert if a configured model disappears (Qwen3.8-27B is a Preview model on Groq).
- One shared quota pool per provider across all tenants (the platform's single account), modelled as platform-level token buckets; per-tenant daily caps; fair-share queueing so one tenant cannot starve others.
- Optional per-tenant own keys: a tenant may supply its own free Groq and AI Studio keys (encrypted at rest); its jobs then draw on its own quota, not the shared pool. Never multiple platform accounts.
- Mock providers for all tests.

### 7.5 Guardrails
- Per-tenant and per-visitor daily caps; queue with user-facing status ("your design will be emailed in a few minutes").
- Cache by file hash: the same plan is never processed twice.
- Privacy and consent: the consent screen discloses that free-tier providers may use submitted content to improve their products (Google AI Studio unpaid services: content and human review; Groq: no training, temporary logging up to 30 days, US storage). Tenants or users who decline get manual mode. Tenant AI policy values: `on`, `groq_only`, `off` (there is no `local_only`, Q32).
- Personal data redaction before any cloud call (not whole-title-block cropping): (1) the upload UI asks the user to crop to the plan area with a preview; (2) local, non-AI redaction in `apps/worker`: Tesseract OCR on our servers plus regex for phone numbers, emails and ID patterns; detected person names, phones, emails, street addresses and ID numbers are blurred, while plan information (unit label, configuration, total area, room labels, dimensions) is kept; (3) staff can review and adjust redaction boxes before AI processing; (4) low redaction confidence routes the job to staff review instead of the cloud. Tesseract is a self-hosted OCR library, not an AI provider (ADR-0011).
- AI images watermarked "Concept visual"; never presented as final renders.
- AI floor plans: a prospect's confirmation of the room list (D6 hybrid) is enough for an indicative deck with price ranges; staff verification in the editor is mandatory before any firm deck, BOQ or quote.

### 7.6 AI providers, compliance, capacity and plans (ADR-0011)
Providers (non-negotiable): Groq free tier and Google AI Studio free tier only, one platform account each. No local models (Q32). No OpenRouter, no paid AI service, ever.

Compliance:
- Google AI Studio is called only for authenticated tenant staff; visitors and client-portal users get Groq-only chains or manual (Q35 decision).
- Google AI Studio is never called for tenants or end users in the EEA, Switzerland or the UK (Gemini API terms allow only paid services for users there). Enforced by tenant region (tenant setting, required at onboarding), actor country and visitor geolocation (Cloudflare `CF-IPCountry` header); those users get Groq-only chains or manual mode. EEA/CH/UK tenants get manual mode entirely until the Groq DPA legal review (Q34). The check is in the router, not in UI code.
- Pilot gating: AI enabled for Blacker Interiors only until Groq confirms free-tier commercial use in writing (Q33). Groq Zero Data Retention is enabled on the platform account from day one.
- Consent screen before the first AI use, per tenant and per visitor: discloses each provider's data use (7.5); declining yields manual mode; consent records are stored (4.3).
- Provider terms (commercial use, data use, regional limits) are recorded in `docs/dependencies.md`; unclear points are open questions, not assumptions.

Capacity:
- One shared quota pool per provider across all tenants; per-tenant daily caps; fair-share queueing (round-robin across tenants with pending jobs); file-hash caching; 80% alerts on pool and per-tenant counters to platform and tenant admins.
- Optional per-tenant own keys for Groq and AI Studio (free tiers), encrypted at rest with envelope encryption, never logged, last four characters shown; jobs under a tenant key draw on that tenant's quota and are excluded from the shared pool accounting. Never multiple platform accounts.

Plans: AI is a bundled subscription feature. Plan allowances (floor plan reads, concept images, text tasks per month) exist only to ration shared capacity, with hard caps and images never unlimited; no AI cost pass-through, no overage packs; at 100% the feature degrades to the manual path with a message, tenant admins are notified at 80% and 100%.

Usage-and-quota dashboard (M18, super admin and tenant admin views): calls by task, provider, model and outcome; tokens; cache hit rate; shared pool usage versus provider limits; per-tenant usage versus allowance; tenants on own keys; provider health and model availability; regional exclusions applied.

Stages: build/pilot and production use the same cloud chains for every tenant (there is no Mac-local stage: Q32 closed with no local models). There is no separate "paid" stage.

Eval harness (Phase 3, Python + LangChain): an eval set of real floor plans with human-verified room data (consented, personal data removed); a script runs every prompt version against every allow-listed model only (Rule 3 forbids calling unapproved models even in evals or spikes) for `floorplan.read`, reports accuracy (room recall and precision, name match, stated-dimension exactness, area error), schema validity, latency and tokens per read; results are stored and drive chain order.

### 7.7 AI framework: LangChain only (Rule 4, ADR-0012)
Scope:
- Every model call, prompt template, output parser, fallback and retry goes through LangChain (Python) in `apps/ai-worker`.
- No direct provider SDK calls (`groq`, `google-genai`) and no other AI framework (LlamaIndex, Vercel AI SDK, Genkit, Haystack, etc.). The web stack (Next.js, NestJS) is unchanged; the rule covers the AI layer only.

Architecture:
- `apps/ai-worker`, Python 3.12, packages `langchain-core`, `langchain-groq`, `langchain-google-genai` (v4+), exact versions pinned and licensed in `docs/dependencies.md`.
- Consumes AI jobs from Valkey via the BullMQ Python client; writes results and `AiJob`/`AiUsage` records through the API; NestJS never calls models.
- LangGraph and LangChain agents (`create_agent`) are not used in v1; adding them needs owner approval.
- LangSmith is forbidden. `LANGSMITH_TRACING=false` is forced in the service; tracing is a custom LangChain callback handler exporting spans to OpenTelemetry.

Implementation:
- Models: `ChatGroq` (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`) and `ChatGoogleGenerativeAI` (`gemma-4-26b-a4b-it`); IDs only from `config/ai-models.allowlist.json`; changes only per Rule 3.
- Gemma thinking level: `high` for floor plans, `minimal` for moderation and copy (Gemma 4 supports only these two); the parameter name is verified in a spike test against the pinned `langchain-google-genai`.
- Groq reasoning settings per task via `ChatGroq` params; supported params verified in a spike test.
- Images are sent as base64 image content blocks in `HumanMessage`; no Files API upload, nothing stored at Google.
- Prompts: `packages/ai/prompts/*.v1` loaded into `ChatPromptTemplate`; prompt version recorded on every `AiJob`.
- Parsing: `JsonOutputParser` on the ```json fenced block, then Pydantic validation. `with_structured_output` is not relied on for Gemma; it is spike-tested and enabled behind a flag only if it works.
- Repair: on validation failure run the `floorplan-repair.v1` chain once, then fall back to the next model.
- Routing: one runnable per task with `.with_fallbacks()` in the approved order and `.with_retry()` for transient errors; quotas, per-tenant caps, region rules (no Google for EEA/CH/UK), circuit breaker and file-hash cache sit in the worker around the chain.
- Metering: callback handler records tokens (`usage_metadata`), latency, provider, model, prompt version, outcome.

Schemas: FloorPlan and every other AI output schema is defined once as JSON Schema in `packages/floorplan`; Zod (TypeScript) and Pydantic (Python) models are generated from it in CI so both sides always match.

Eval harness: Python, LangChain; runs every prompt version against every allow-listed model and never against an unapproved one (Rule 3).

CI checks: fail on imports of `groq`, `google.genai`, `google.generativeai`, `openai`, `anthropic`, `llama_index` or any non-LangChain AI SDK outside the LangChain integration packages themselves; fail if LangSmith tracing is enabled anywhere (`LANGSMITH_TRACING`, `LANGCHAIN_TRACING_V2`, `LANGSMITH_API_KEY` present or true).

## 8. Floor plan to design deck pipeline
1. Upload: PDF, PNG/JPG, DXF; or start blank.
2. Digitise:
   - Manual mode (staff): trace walls/rooms in the 2D editor, or fill a room list form (name, length, width).
   - AI mode (staff and end users): model routing per 7.3 returns `FloorPlan` JSON with confidence scores.
3. Scale calibration from one known dimension.
4. Verify (hybrid, D6): staff confirm in the editor with low-confidence items highlighted; mandatory before any firm deck, BOQ or quote. Prospects confirm the AI-read room list in a simple form, which is sufficient only for an indicative deck.
5. Model: 3D extrusion; place catalog modules snapped to walls with clearance checks.
6. Style: style, palette, budget tier, per-room options.
7. Visuals per room, priority: designer renders > catalog moodboards. No cloud image model (Rule 2). Node A SD 1.5 concept visuals are not used (Q32: no local models).
8. Auto BOQ draft from modules and geometry using the tenant rate card; staff review before client sees it.
9. Deck: HTML templates rendered by Playwright; sections: cover, about firm, floor plan, top view, room pages, material specs, indicative budget or BOQ, timeline, terms, contact. Branded, localised, versioned, lockable sections.
10. Generation modes:
   - Firm-generated: sent by email, link, or WhatsApp click-to-chat; view tracking (opens, time per page, downloads).
   - Self-serve: prospect uses the widget, crops the plan, consents, uploads (AI mode, Groq-only chain), confirms the room list, picks styles, sees a budget range, and downloads an instant deck watermarked "Indicative, subject to site measurement" with prices as ranges only, after giving contact details; a lead is created in M1 with the deck attached. A firm deck follows staff verification.

## 9. Core data entities
Tenant, CustomHostname, User, Role, Permission, Team, Lead, Activity, Client, Contact, Property, Project, FloorPlan, Room, Opening, DesignVersion, StyleSelection, Asset, Deck, DeckVersion, DeckView, CatalogItem, PriceList, Quote, QuoteVersion, QuoteSection, QuoteLine, TaxProfile, PaymentSchedule, Contract, ChangeOrder, Invoice, Payment, Vendor, PurchaseOrder, GRN, StockItem, ProductionOrder, Task, Milestone, SiteLog, Inspection, Snag, Ticket, Document, NotificationTemplate, AiJob, AiUsage, AiPlan, TenantAiKey, AiConsent, AiEvalRun, QuotaCounter, AuditEvent, Webhook, ApiKey.

## 10. External services (all free)
| Need | Choice | Fallback |
|---|---|---|
| DNS, SSL, CDN, WAF, tunnel, custom hostnames | Cloudflare free plan | n/a |
| Secondary node | Oracle Cloud Always Free | Second local machine |
| Offsite backup | Cloudflare R2 free tier (10 GB) | Node B only |
| AI (cloud), the only permitted providers | Groq free tier, Google AI Studio free tier (one platform account each; optional tenant own keys) | Manual (no local models, Q32) |
| FX rates on quotes (4.2) | Free public ECB-based source (e.g. Frankfurter) | Staff-entered rate |
| Transactional email | Brevo or Resend free tier | Gmail SMTP |
| Maps | Leaflet + OpenStreetMap | Address text only |
| Calendar | Google / Microsoft calendar APIs | ICS file attachments |
| Lead ads | Meta / Google lead-form webhooks | CSV import |
| Code hosting and CI | GitHub free (hosted runners for tests within 2,000 min/month) + self-hosted runner on Node A for builds and deploys; images in a self-hosted zot registry | n/a |

## 11. Roadmap and exit criteria
- Phase 0, Foundation and infrastructure: monorepo, Docker Compose, Node A + Node B, Cloudflare Tunnel, domains from section 5, Keycloak, tenancy + RLS, RBAC, i18n/RTL, audit log, observability, backups + restore test, failover runbook, CI with self-hosted runner. Exit: tenant isolation tests pass; Blacker user signs in at `designos.ruthranraghavan.com` in English, Tamil and Arabic; restore test passes.
- Phase 1, CRM + Clients + Projects (M1, M2, M15 basics). Exit: lead to project end to end.
- Phase 2, Catalog + Estimation + Quote PDF (M7, M8). Exit: section 12 fixtures pass; PDF matches reference quality.
- Phase 3, AI router + Floor plan + Design studio + Deck + Client portal + custom hostnames (M3 to M6, section 7, 8). Exit: `reference/floor-plan.jpeg` processed in both manual and AI mode; deck comparable to `reference/design-views.pdf`; self-serve flow on a test custom hostname creates a lead; AI fallback test passes; eval harness runs against the eval set and stores results; section 12.4 fixtures pass.
- Phase 4, Contracts + Billing (M9, M10).
- Phase 5, Procurement + Production + Execution (M11 to M13), offline PWA.
- Phase 6, After-sales, Analytics, Admin, public API, webhooks (M14, M17, M18).
Each phase: plan, build, tests, docs, zero-cost audit (dependencies, licences, quotas), demo script, then stop for review.

## 12. Acceptance fixtures
### 12.1 Quote (from reference/sample-quote.pdf)
- Section totals: Kitchen 5,79,750 | Living 5,11,762.50 | Master Bedroom 1,81,625 | Bedroom 2 2,21,075 | Bedroom 3 1,92,475 | Misc 66,675 | Design and Logistics 50,000.
- Grand total 18,03,362.50, rounded 18,03,363; Indian amount in words; payment schedule 60/30/10.
- Expected warnings: Balcony seating area (4 x 2 = 8, stated 15); Bedroom 3 vanity units (4 x 4 = 16, stated 8); serial numbers (6 missing, 12 before 10); Hydraulic COT at zero; term conflicts (granite, civil works, transport quoted but terms say EXTRA / customer scope); floor plan image shows 213/4 while quote says 216/4.
- Same quote re-priced for a UAE tenant in AED, 5% VAT, sq.m must compute correctly.
### 12.2 AI router
- Primary returns 429 > fallback 1 used; all providers fail > manual path offered; same file uploaded twice > cached result, no second call; tenant policy `off` > no cloud call made; tenant policy `groq_only` > no AI Studio call made.
### 12.3 Domains
- Request to a verified custom hostname resolves the right tenant; unverified hostname returns 404; no hostname is hardcoded (grep check in CI).

### 12.4 AI compliance and capacity
- Tenant region EEA/CH/UK, or visitor with `CF-IPCountry` in that set > no Google AI Studio call; Groq chain used; image task offers the manual path.
- Job initiated by a visitor or client-portal user > no Google AI Studio call under any policy; staff job > full chain.
- Tenant with `aiEnabled = false` (every tenant except Blacker during the pilot) > manual path, no provider call.
- Image with a phone number and a person name in the title block > both blurred, unit label and room dimensions untouched, before the cloud call; low OCR confidence > job routed to staff review, no cloud call.
- Consent declined > no provider call; manual path offered; consent record stored.
- Tenant with own Groq key > call uses the tenant key; shared pool counter unchanged; tenant counter incremented.
- Shared pool at provider limit > jobs queue fair-share across tenants; no 429 storm (at most one probe per minute per provider).
- Tenant at 100% of image allowance > request refused with manual path; 80% notification sent once per period.
- Grep check: no provider client or base URL other than Groq and Google AI Studio exists in the repo (no local providers, Q32); no import of `groq`, `google.genai`, `google.generativeai`, `openai`, `anthropic`, `llama_index` or other AI SDKs outside LangChain integration packages; no LangSmith tracing variable set.
## 13. Out of scope for v1
Native mobile apps (PWA instead), full CAD editing, vendor marketplace, paid adapters (card gateways, WhatsApp Business API, SMS), any paid or non-approved AI provider (permanently, not just v1).

Changed on 2026-10-10 (owner's decision after the first demo): in-house photoreal rendering was on this list and is now in scope, as renders made with Blender on our own server (ADR-0013). Pictures made by AI stay out (section 7, Q32).
