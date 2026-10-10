# ADR-0011: AI providers are strictly Groq free tier and Google AI Studio free tier

Status: Accepted (project rule, 2026-10-04). Supersedes the earlier ADR-0011 "AI monetisation" (OpenRouter, managed/BYOK plans, cost billing), which is withdrawn in full.  
Deciders: Ruthran Raghavan  
Source: PRD 4.5, 7, M10, M18, 12.2, 12.4; extends ADR-0006 (AI provider router)

**Context.** The project owner has set a non-negotiable rule: the only cloud AI providers are the Groq free tier and the Google AI Studio free tier. No OpenRouter (free or paid), no paid AI service, no other cloud provider, ever. Free tiers come with data-use terms, regional restrictions and tight shared quotas, so the design must make the rule enforceable, keep the product lawful in every launch market, and ration capacity fairly across tenants. Whether optional local models (Mac-local during pilot, Stable Diffusion 1.5 on Node A) are kept is a separate pending decision (open question Q32); this ADR is complete either way.

**Decision.**

*Rule and enforcement*
- `apps/ai-worker` (LangChain only, ADR-0012) instantiates exactly these providers: `ChatGroq`, `ChatGoogleGenerativeAI`, LangChain fake models for tests, and, only if Q32 keeps local models, `ChatOllama` and a diffusers SD 1.5 runnable. Adding any other provider is a breaking change to this ADR and is blocked by a CI test that lists registry providers plus the banned-import and hostname greps of ADR-0012 (`openrouter`, `api.openai.com`, `anthropic`, `together`, `replicate`, `fireworks`, `mistral`, etc.; list in `tooling/forbidden-ai-providers.txt`).
- One platform account per provider. Keys live in the sops-encrypted environment. Creating additional accounts to multiply quota is prohibited by this ADR and by both providers' terms (Groq: one free account per person; Google: one project's free quota per developer).
- AI is a bundled subscription feature: no AI usage charges, no cost pass-through, no overage packs, no margin accounting. `AiUsage` records tokens and outcomes for capacity management only; it has no cost or currency columns.

*Rules 2 and 3 (owner's verbatim text, 2026-10-04, applied)*
- RULE 2 (NON-NEGOTIABLE): From Google AI Studio, only Gemma 4 models may be used, and only the model I approve. Currently approved: gemma-4-26b-a4b-it. No Gemini, Imagen or Veo models, ever. A CI check fails on any model ID outside the allow-list.
- RULE 3 (NON-NEGOTIABLE): Model changes require owner approval. Scope: every AI model ID in the project (Groq and Google AI Studio).
  1. Never add, remove, rename, replace or re-order model IDs in config, code, prompts, tests or docs without my explicit written approval in the current session.
  2. Never call an unapproved model for any purpose, including evals, spikes or tests.
  3. When a new model appears (e.g. Gemma 5) or an approved model is deprecated, change nothing. Write a proposal in docs/model-proposals/YYYY-MM-DD-<model>.md (what changed, why, impact, eval plan, rollback) and stop.
  4. After I approve, record the approval in docs/model-changes.md (date, change, approved by Ruthran Raghavan, proposal link), then implement.
  Enforcement: config/ai-models.allowlist.json is the single source of truth; CI fails if it differs from the last entry in docs/model-changes.md or if any model ID in the repo is outside it; CODEOWNERS on both files; the runtime router never auto-discovers or auto-switches models, and the hourly model-list check only alerts.
- Consequence applied immediately: the 31B Gemma 4 variant was removed everywhere (approved change, see `docs/model-changes.md`); the former Gemini image step is removed; image generation has no cloud provider.

*Chains (config, not code; PRD 7.3)*
- Floor plan reading: Groq `qwen/qwen3.8-27b` (primary) → AI Studio `gemma-4-26b-a4b-it` (fallback) → manual.
- Text: Groq `openai/gpt-oss-120b` → Groq `qwen/qwen3.8-27b` → AI Studio `gemma-4-26b-a4b-it` → feature hidden.
- Moderation: Groq `qwen/qwen3.8-27b` → AI Studio `gemma-4-26b-a4b-it` → staff review.
- Room visuals and moodboards: no cloud model (Rule 2 bans Gemini, Imagen and Veo) → designer uploads / catalog moodboards.
- Public visitors and client-portal users: Groq steps only, then manual / feature hidden / staff review.
- If Q32 keeps local models: Mac-local Ollama first in every chain during pilot; Node A SD 1.5 before designer uploads for images.
- Failover triggers, circuit breakers, timeouts and structured-output handling are unchanged from ADR-0006.

*Audience and pilot gating (Q33, Q35 decisions, 2026-10-04)*
- Google AI Studio (`gemma-4-26b-a4b-it` only) is used only for jobs initiated by authenticated tenant staff. Public visitors (self-serve generator) and client-portal users (homeowners) get Groq-only chains, or the manual path when Groq is unavailable; the router derives this from `actor.kind` on the job, never from UI flags.
- Until Groq confirms free-tier commercial use in writing, AI features are enabled for tenant Blacker Interiors only (`tenant.aiEnabled`, default false, super-admin controlled); all other tenants get manual mode. Groq Zero Data Retention is enabled on the platform account from day one. The support ticket text is in `docs/legal/groq-support-ticket.md`.

*Regional compliance*
- The Gemini API additional terms permit only Paid Services for API clients made available to users in the EEA, Switzerland and the UK; Google has confirmed the test is the end user's location, with IP geolocation as the primary signal. Because the platform will never enable billing, the router removes every `google-ai-studio` step when either of these is true: the tenant's `region` is in the EEA/CH/UK set, or the request's visitor country (Cloudflare `CF-IPCountry`, passed through the tunnel and recorded on the job) is in that set. Affected users get Groq-only chains for floor plan, text and moderation, and the manual path for images. The country set is config (`AI_STUDIO_EXCLUDED_COUNTRIES`), seeded with the 30 EEA states, CH, GB and their dependencies, with `XX`/`T1` (unknown/Tor) treated as excluded.
- Tenant `region` is mandatory at onboarding; a tenant with staff in an excluded region but clients elsewhere still gets the exclusion for staff-initiated jobs (the actor's country is checked too).
- Groq stores retained data in US buckets and offers a DPA and Zero Data Retention; ZDR is enabled from day one. EEA/CH/UK tenants get manual mode entirely until a legal review of the Groq DPA (Q34 decision); launch markets are India and UAE.

*Consent and data minimisation*
- A consent step precedes the first AI use for every tenant (admin, on behalf of staff) and every visitor or client (per session, remembered by `AiConsent`). It names the providers in that user's chain and states: Google AI Studio unpaid services use submitted content and responses to improve Google products and may have human reviewers read it; Groq does not train on customer data, does not retain inference data by default except temporary logs (up to 30 days) for reliability or abuse, stored in the United States. Declining stores a `declined` record and routes every task to the manual path.
- Personal-data redaction before any cloud call (corrected 2026-10-04: redact personal text only, never crop the whole title block). Pipeline, as a `redact` job in `apps/worker` (TypeScript) that must complete before an `ai` job is enqueued: (1) the upload UI asks the user to crop to the plan area with a preview; (2) local, non-AI redaction: Tesseract OCR running on our servers (`tesseract.js` with the Apache-2.0 engine and traineddata) finds text boxes; regexes flag phone numbers, emails and ID patterns (Aadhaar, PAN, Emirates ID, passport-like); a name heuristic flags honorific-led tokens (Mr, Mrs, Ms, Dr, M/s) and the client-name fields already known to the lead; street-address heuristics flag door numbers with street words. Flagged boxes are blurred with `sharp`; plan information (unit label such as 213/4, configuration such as 3 Bed + 3 Toi, total area, room labels, dimensions) is kept. (3) Staff can review and adjust boxes before AI processing; the redaction map is stored with the asset. (4) If OCR confidence is low or the image has dense unclassified text, the job goes to staff review instead of the cloud. Names, addresses and project references are never included in prompts.
- Tesseract is a self-hosted, deterministic OCR library (Apache-2.0) with no network calls and no generative model; it does not go through LangChain. Owner confirmed (Q40, 2026-10-04): Tesseract is permitted OCR tooling, not an AI provider under Rule 1 and not a local model under Q32, even though Tesseract 4+ uses an LSTM recogniser internally.

*Capacity*
- One shared quota pool per provider: token buckets in Valkey mirroring the provider's published limits (requests per minute, tokens per minute, requests and tokens per day) per model, set in config and refreshed when Groq or Google change them. The router never issues a request the bucket cannot cover; it queues instead. On a 429 the breaker records a cooldown and at most one probe per minute per provider is allowed, so the platform never hammers a free tier.
- Fair-share queueing: a dispatcher keeps a pending list per tenant in Valkey and feeds the execution queue round-robin across tenants with pending work (visitors of a tenant count under that tenant), so a bulk importer cannot starve others. Priority classes: interactive staff jobs before self-serve visitor jobs before batch jobs.
- Per-tenant daily caps and per-visitor caps as in ADR-0006; monthly plan allowances (floor plan reads, concept images, text tasks) exist only to ration the shared pool; images are never unlimited on any plan. At 80% of a tenant counter the tenant admin is notified once per period; at 100% the feature degrades to the manual path with a message. At 80% of the shared pool the platform is alerted and new visitor jobs are deferred to off-peak.
- File-hash caching (ADR-0006) is unchanged and is the main lever: identical plans are never processed twice.
- Optional tenant own keys: a tenant may store its own free Groq and AI Studio keys in `TenantAiKey` (AES-256-GCM data key wrapped by a platform KEK from the sops environment; plaintext decrypted in the worker only for the call; never logged or returned; last four characters shown; audit on create, rotate, delete and use). Jobs under a tenant key use a per-tenant bucket set and do not touch the shared pool. The regional rule still applies to tenant-keyed AI Studio calls. This is the only sanctioned way to add quota.

*Dashboard*
- The usage-and-quota dashboard (M18) replaces any margin view: calls by task, provider, model and outcome; tokens; cache hit rate; shared pool usage against each provider limit with 80% markers; per-tenant usage against allowances; tenants on own keys; provider health and model availability from the hourly model-list check; count of regional exclusions and consent declines. Tenant admins see their own slice.

*Eval harness (Phase 3)*
- `packages/ai/eval`: manifest of floor plan images with human-verified `FloorPlanDraft` ground truth from consenting sources with personal data removed; CLI `pnpm ai:eval --task floorplan.read --models all|<list>` runs each configured model through the real provider classes, within the shared pool limits and a per-run request cap, and reports room recall and precision, name match rate, stated-dimension exact-match rate, area MAPE, schema-valid rate, p50/p95 latency and tokens per read. Results are stored in `AiEvalRun` and in `docs/evals/`, and chain order changes cite the latest run.

*Enforcement on GitHub Free (2026-10-04)*
- GitHub Free does not enforce branch protection, required checks or CODEOWNERS reviews on private repos. The rules in this ADR and ADR-0012 are therefore enforced locally by lefthook `pre-commit` and `pre-push` hooks running `tooling/run-guards.sh` (allow-list check against `docs/model-changes.md`, model-ID scan, AI-SDK import and hostname scan, LangSmith check, hostname check, gitleaks), and again by the `guards` GitHub Actions workflow on every push; a failure on `main` opens a `ci-failure` issue assigned to the owner. See `docs/non-negotiables.md` section D.

**Consequences.** Zero AI spend by construction; the product is usable in every market because the manual path is always present; EEA/CH/UK users get a reduced AI experience (no image generation); throughput is bounded by two free tiers, so self-serve generation is explicitly queued and emailed rather than instant. The design is unchanged if Q32 drops local models.

**Alternatives considered.** OpenRouter or any paid API (forbidden by the project rule); multiple free accounts (forbidden by the rule and by provider terms); enabling Google Cloud billing to legitimise EEA use (forbidden: it makes every call a Paid Service); skipping the regional check and relying on terms being unenforced (rejected: breach of terms and a data-protection risk).

**Verification.** PRD 12.2 and 12.4 fixtures with mocks: 429 → fallback; all fail → manual; cache hit; `off` → no call; `groq_only` → no AI Studio call; EEA tenant or visitor → no AI Studio call; consent declined → no call; tenant key → shared pool unchanged; pool at limit → queued, one probe per minute; 100% allowance → manual; CI provider allow-list and forbidden-vendor grep; key-encryption round-trip and no-plaintext-in-logs test.

**Addendum (2026-10-10, Q32 closed; Phase 3 S1).** The owner decided that there are no local models
(`docs/open-questions.md` Q32). The clauses above that begin "if Q32 keeps local models" no longer apply:
`apps/ai-worker` instantiates `ChatGroq`, `ChatGoogleGenerativeAI` and LangChain fake models for tests, and
nothing else. The two cloud providers and the approved models are exactly as before.
