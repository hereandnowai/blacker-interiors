# ADR-0006: AI provider router (`packages/ai`)

Status: Accepted (2026-10-04, owner answers Q1 to Q12 and D6); amended 2026-10-04 to align with ADR-0011 and ADR-0012  
Deciders: Ruthran Raghavan  
Source: PRD.md, CLAUDE.md, reference/

**Context.** PRD 7 and the model map: per-task chains across Groq free tier, Google AI Studio free tier and (if Q32 keeps them) local models, the only providers permitted by ADR-0011; fallback on error/timeout/429; circuit breakers; per-tenant policy (`on`, `groq_only`, `off`, and `local_only` only if Q32); caps and metering; caching by file hash; mocks for tests; hourly model-list health checks.

**Decision.**
- Implementation lives in `apps/ai-worker` (Python 3.12, LangChain only, ADR-0012). A model registry entry per allow-listed model: `{ id, provider: 'groq'|'google-ai-studio' (plus 'ollama'|'diffusers-sd15' only if Q32), capabilities: { vision, text, jsonSchema, tools, imageGen }, dataUse: 'trains_on_data'|'no_training'|'self_hosted' }`, instantiated as `ChatGroq` or `ChatGoogleGenerativeAI`. Tasks are typed: `floorplan.read`, `text.generate`, `moderation.check`, `image.concept`, later `tools.assist`, `embed`. `packages/ai` (TypeScript) holds only job contracts, prompt files, the enqueue client and mocks.
- Configuration (not code) defines `chains: { [task]: [{ provider, model, timeoutMs, maxOutputTokens }] }`, caps, and prompt versions; loaded through `packages/config` with Zod validation, hot-reloadable per deployment, overridable per tenant for policy only (tenants cannot pick arbitrary cloud models in v1).
- Selection: filter the chain by tenant policy (`off` → manual path immediately; `groq_only` → no AI Studio; `local_only` → local providers only, if Q32; `on` → all), by regional rule (no `google-ai-studio` for EEA/CH/UK tenant region or visitor country, ADR-0011), by consent state, and by required capability, skip providers whose breaker is open, call in order. Failover triggers: network error, HTTP 5xx, 429, timeout, schema validation failure after one repair attempt. No retries within a provider except honouring `Retry-After` of at most 5 s on 429 once.
- Fallback and retry are LangChain `.with_fallbacks()` and `.with_retry()` per task runnable (ADR-0012); the circuit breaker per provider+model wraps around the runnable: opens after 5 failures in 60 s, half-open after 300 s; state in Valkey so all workers share it.
- Execution only in `apps/ai-worker` on the `ai` BullMQ queue (Python client); the API enqueues and returns a job id; the UI polls or receives push. Job payload carries tenant, actor (user or hashed visitor id), task, input asset hash, policy snapshot, visitor country, consent id, prompt version. Results and usage rows are written back through internal API endpoints; the worker has no DB credentials.
- Caching: key = `sha256(input bytes) + task + schemaVersion + promptVersion + model family`; results stored on `AiJob` (`cacheKey` unique per tenant scope: tenant-wide for staff uploads, global for identical public uploads only if the tenant allows). A cache hit records an `AiUsage` row with `cached = true` and zero tokens.
- Quotas: `QuotaCounter` rows `(tenantId, scope, key, period, used, cap)`; checked before enqueue and again before invoke; per-visitor caps keyed by salted hash of IP + cookie; alert at 80% to tenant admin and platform. Provider free-tier limits are modelled as platform-level counters (RPM/TPM/TPD) and respected by a token-bucket limiter in Valkey.
- Metering: every call writes `AiUsage { provider, model, task, promptTokens, completionTokens, latencyMs, outcome: ok|fallback|failed|cached|blocked, errorClass }`; exposed to Grafana via Prometheus metrics and to M17.
- Structured output: `JsonOutputParser` on the fenced ```json block, then Pydantic validation against the generated model; one `floorplan-repair.v1` pass, then fail over. `with_structured_output` only behind a flag after a passing spike (ADR-0012).
- Health: startup and hourly job calls `listModels()` per provider and alerts (GlitchTip + ntfy) when a configured model is missing; Groq `qwen/qwen3.8-27b` is Preview per the sheet and is expected to churn.
- Capacity: one shared quota pool per provider (token buckets per provider limit), fair-share dispatcher across tenants, optional tenant own keys with separate buckets; details in ADR-0011.
- Mocks: LangChain fake chat models scripted with a sequence of outcomes (`ok`, `429`, `timeout`, `invalid_json`) and recorded fixture responses in Python; TypeScript mocks in `packages/ai` for API/UI tests; no network in tests.
- Images: `image.concept` has no cloud provider (Rule 2); it exists only if Q32 keeps Node A SD 1.5, and then returns bytes; the worker watermarks "Concept visual" with `sharp` before storing; never stored unwatermarked. Prompt templates are versioned files with a changelog.
- Privacy: the consent screen lists the providers that may process the upload under the tenant policy and their `dataUse` label (Google AI Studio free tier uses content to improve products with possible human review; Groq no training, temporary logs, US storage). Declining routes to the manual path. Images are stripped of title blocks and personal text before any cloud call (ADR-0011).

**Consequences.** Adding a provider is a class plus config; swapping models is config; tests never touch providers. Latency for public users is a queue wait, communicated as "your design will be emailed".

**Alternatives.** Direct provider SDK calls with an in-house router (forbidden by ADR-0012); LlamaIndex, Vercel AI SDK, Genkit (forbidden); LiteLLM proxy (another service and a second source of truth); LangGraph for the repair loop (deferred, needs owner approval).

**Verification.** PRD 12.2 and 12.4: primary 429 → fallback; all fail → manual; duplicate upload → cache hit, no call; `off` → no call; `groq_only` → no AI Studio call; EEA visitor → no AI Studio call; breaker opens and closes; quota at cap blocks with a user-facing message; 90% coverage.

**Addendum (2026-10-10, Q32 closed; Phase 3 S1).** The owner decided that there are no local models
(`docs/open-questions.md` Q32). Every clause above that begins "if Q32" no longer applies: the registry holds the
providers `groq` and `google-ai-studio` only, the workspace policy is `on`, `groq_only` or `off` (`local_only` was
removed by migration `0053_ai_policy_cloud_only.sql`), and `image.concept` does not exist. No model ID and no
chain order is changed by this; `config/ai-models.allowlist.json` is untouched.
