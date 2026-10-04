# ADR-0012: LangChain is the only AI framework

Status: Accepted (project rule 4, 2026-10-04)  
Deciders: Ruthran Raghavan  
Source: PRD 3, 7.7, 12.4; builds on ADR-0005 (schemas), ADR-0006 (router), ADR-0011 (providers)

**Context.** The AI layer must be auditable against two earlier rules: only Groq and Google AI Studio free tiers (ADR-0011) and model IDs only from the allow-list. A single framework with a uniform call path makes those rules enforceable by CI and keeps prompts, parsers, fallbacks and metering in one place. The owner has set a non-negotiable rule: LangChain is the only AI framework. The web stack is unaffected.

**Decision.**

*Scope*
- Every model call, prompt template, output parser, fallback and retry goes through LangChain (Python). No direct provider SDK calls (`groq`, `google-genai`) and no other AI framework (LlamaIndex, Vercel AI SDK, Genkit, Haystack, Semantic Kernel, DSPy, etc.). Next.js and NestJS are unchanged; the rule covers the AI layer only.

*Architecture*
- New service `apps/ai-worker`: Python 3.12, dependencies pinned to exact versions with `uv` lockfile: `langchain-core`, `langchain-groq`, `langchain-google-genai` (v4+, which uses the consolidated `google-genai` SDK), `pydantic`, `bullmq` (Python client), `opentelemetry-sdk`, `httpx`. Versions and licences in `docs/dependencies.md`.
- The worker consumes the `ai` queue from Valkey with the BullMQ Python client (same queue names and job payloads the TypeScript side enqueues through `packages/ai`). It writes results and `AiJob`/`AiUsage` records through authenticated internal API endpoints on NestJS; it has no database credentials. NestJS and `apps/worker` never call models.
- LangGraph and LangChain agents (`create_agent`) are not used in v1. Adding either requires the owner's written approval recorded as an amendment to this ADR.
- LangSmith is forbidden (third-party service). The service forces `LANGSMITH_TRACING=false` and unsets `LANGCHAIN_TRACING_V2`, `LANGSMITH_API_KEY`, `LANGCHAIN_API_KEY` at startup regardless of the environment. Tracing is a custom `BaseCallbackHandler` that opens an OpenTelemetry span per chain and per model call and exports to the Node A collector (ADR-0007).

*Implementation*
- Models: `ChatGroq` for `openai/gpt-oss-120b` and `qwen/qwen3.8-27b`; `ChatGoogleGenerativeAI` for `gemma-4-26b-a4b-it` only (Rule 2). Model IDs come only from `config/ai-models.allowlist.json`, loaded and validated at startup; a model ID not in the file cannot be instantiated.
- Gemma thinking level: `high` for floor plan reading, `minimal` for moderation and copy (Gemma 4 supports only these two). The exact parameter name in the pinned `langchain-google-genai` is verified by a spike test before the value is committed to config.
- Groq reasoning settings are set per task through `ChatGroq` parameters; the supported parameter set for each model is verified by a spike test and recorded in `docs/evals/spikes.md`.
- Images are passed as base64 image content blocks inside `HumanMessage`; the Files API is never used, so nothing is stored at Google. Images are cropped and stripped of personal text first (ADR-0011).
- Prompts live in `packages/ai/prompts/<task>.v<N>` (plain text with named placeholders) and are loaded into `ChatPromptTemplate`; the prompt version is recorded on every `AiJob` and on every usage row. Prompt changes are new versions, never edits.
- Parsing: `JsonOutputParser` applied to the ```json fenced block in the response, followed by Pydantic validation against the generated model. `with_structured_output` is not relied on for Gemma; it is spike-tested per model and enabled only behind a config flag where it passes.
- Repair: on Pydantic validation failure the `floorplan-repair.v1` chain runs once with the original output and the validation errors; if it still fails the runnable falls back to the next model in the chain.
- Routing: one runnable per task, built as `primary.with_fallbacks([fallback1, fallback2])` in the approved order from config, each step wrapped with `.with_retry()` for transient errors (connection errors, 5xx) with bounded attempts and jitter; 429 is not retried on the same provider but triggers fallback and a breaker cooldown. Quotas, per-tenant caps, region rules (no Google for EEA/CH/UK), consent, circuit breaker and file-hash cache sit in the worker around the chain, before `invoke`, exactly as ADR-0011 specifies.
- Metering: the callback handler records tokens from `usage_metadata`, latency, provider, model, prompt version and outcome (`ok`, `fallback`, `repaired`, `failed`, `cached`, `blocked`) and posts an `AiUsage` record per model attempt through the API.

*Schemas*
- FloorPlan, FloorPlanDraft, moderation verdict and every other AI output schema are defined once as JSON Schema (draft 2020-12) in `packages/floorplan/schema/*.schema.json`. CI generates Zod (TypeScript, `json-schema-to-zod`) and Pydantic (Python, `datamodel-code-generator`) from them and fails if the generated files are stale. Neither side hand-writes these models. This amends ADR-0005, where Zod was the source.

*Eval harness*
- Python, LangChain, in `apps/ai-worker/eval`: runs every prompt version against every allow-listed model (never an unapproved one, Rule 3) for each task with ground truth, within pool limits and a per-run cap, and stores `AiEvalRun` rows and a Markdown report (ADR-0011).

*CI checks*
- A Python import linter (ruff custom banned-imports rule plus a grep) fails on `groq`, `google.genai`, `google.generativeai`, `openai`, `anthropic`, `llama_index`, `vertexai`, `cohere`, `mistralai`, `together`, `replicate`, `transformers` pipelines used for inference, and any other AI SDK, anywhere outside the LangChain integration packages themselves (which are third-party site-packages, not our code).
- A TypeScript check fails on `ai`, `@ai-sdk/*`, `@google/genai`, `@google/generative-ai`, `groq-sdk`, `openai`, `@anthropic-ai/*`, `llamaindex`, `@genkit-ai/*` in any `package.json` or import.
- A check fails if `LANGSMITH_TRACING`, `LANGCHAIN_TRACING_V2` or a LangSmith API key appears in any env example, compose file or code with a truthy value.
- The provider allow-list test from ADR-0011 is unchanged.

**Consequences.** Two runtimes (Node and Python) in the monorepo: Turborepo runs `uv`-based tasks for the Python app; one more container on Node A and Node B. All AI behaviour is in one service with one call shape, so rule audits are greps plus one test. Gemma structured output and thinking parameters depend on spike results, which are recorded before Phase 3 code starts.

**Alternatives considered.** LangChain.js inside the existing TypeScript worker (rejected by the rule's explicit choice of LangChain Python and of a separate service); direct SDKs with a thin in-house router (forbidden); LangGraph for the repair loop (deferred, needs approval); Vercel AI SDK, Genkit, LlamaIndex (forbidden).

**Verification.** Spike tests recorded in `docs/evals/spikes.md` (Gemma thinking parameter, Groq reasoning params, `with_structured_output` per model); unit tests with LangChain fake chat models (`FakeListChatModel` / `GenericFakeChatModel`) for fallback order, retry policy, repair-once behaviour, parser on fenced JSON, callback metering and LangSmith lock-out; CI banned-import and tracing checks; generated-schema freshness check; PRD 12.2 and 12.4 fixtures.
