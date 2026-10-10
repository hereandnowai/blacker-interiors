# First checks before the AI part of Phase 3 (open question Q39)

Run on 2026-10-10 on the development Mac, with the owner's Groq key (free tier), through LangChain only, against
the two approved Groq models and no other (Rules 3 and 4). The scripts are `apps/ai-worker/spikes/q39.py` and
`apps/ai-worker/spikes/bullmq_consume.py`. Every prompt was made up for the purpose (a sentence about a flat with
two rooms; a red square drawn by the script): nothing of a client's was sent. About thirty small calls were made.

Pinned versions (as recorded in `docs/dependencies.md`): Python 3.12.12, `langchain-core` 1.6.6, `langchain-groq`
1.1.3, `langchain-google-genai` 4.4.0, `pydantic` 2.13.5, `bullmq` (Python) 3.3.0; on the TypeScript side
`bullmq` 6.3.11. Valkey 9.1.2.

## 1. Groq: what each approved model accepts

| Check | `openai/gpt-oss-120b` | `qwen/qwen3.8-27b` |
| --- | --- | --- |
| A plain call through `ChatGroq` | works | works |
| `usage_metadata` on the answer (for metering) | input, output and total tokens, and output token details | input, output and total tokens |
| `reasoning_effort` | `low`, `medium`, `high` only; `none` and `default` are refused (HTTP 400) | `none`, `default`, `low`, `medium`, `high` are all accepted |
| `reasoning_format` | `hidden` and `parsed`; `raw` is refused. With `parsed`, and by default, the reasoning comes back beside the answer (`additional_kwargs.reasoning_content`) | `hidden`, `parsed` and `raw` are accepted; no reasoning came back for a one-word answer |
| `with_structured_output(..., method="json_schema")` | works: a valid object of the Pydantic model | works |
| `with_structured_output(..., method="function_calling")` | works | works |
| `with_structured_output(..., method="json_mode")` | answers in JSON, but not in the model's shape unless the prompt spells the shape out (it gave a list of names) | the same |
| A fenced `json` block read with `JsonOutputParser`, then Pydantic | works | works |
| A picture as a base64 content block | **refused**: "content must be a string". It reads text only | works, both as an `image_url` data URI and as LangChain's standard image block; it named the colour |

What follows for the build:

- The chains in the allow-list fit what the models can do: only `qwen/qwen3.8-27b` reads pictures, and it is the
  one that `floorplan.read` and `moderation.check` use. `openai/gpt-oss-120b` is in the text chains only.
- Reasoning settings are per model and come from configuration: `reasoning_effort="none"` is valid for one model
  and an error for the other. A value a model refuses is an HTTP 400, which must not be retried.
- Structured output works on both Groq models with `json_schema` and with `function_calling`. ADR-0012 keeps
  `JsonOutputParser` on a fenced block followed by Pydantic as the way that works for every provider, and allows
  `with_structured_output` behind a flag after a passing check: for the two Groq models that check has passed.
  `json_mode` is not used.
- Pictures go as base64 content blocks, as ADR-0012 says; no file is uploaded anywhere.
- Token counts are on every answer, so metering can read `usage_metadata`.

## 2. BullMQ: a job from TypeScript, taken by Python

A job named `floorplan.read` with the tenant envelope and a note in Tamil, Arabic and English was put on a
throwaway queue by BullMQ 6.3.11 (TypeScript) and taken by a `Worker` of BullMQ 3.3.0 (Python). The Python side
read the job's name and data unchanged, and its answer came back to the TypeScript side through
`job.waitUntilFinished` with the job in the state `completed`. The queue was removed afterwards. So the `ai`
queue can be produced by `packages/ai` and consumed by `apps/ai-worker` as ADR-0012 says.

## 3. Google AI Studio: not checked, because there is no key

Nothing was called. Read from the pinned `langchain-google-genai` 4.4.0 without calling it:
`ChatGoogleGenerativeAI` has the fields `thinking_budget` and `thinking_config`, and **no field named
`thinking_level`**. Whether Gemma's two thinking levels (PRD 7.7: high for floor plans, minimal for the rest) are
set through `thinking_config`, and whether `with_structured_output` works with the approved Gemma model, is
**still open** until the owner has a Google AI Studio key (and has said that Google AI Studio stays, P3-Q1).
Until then the Google step of each chain is built and tested against a stand-in only, and is switched off.

## 4. Things noticed on the way

- `langchain-core` brings the `langsmith` package with it (0.14.7, MIT) as a library it depends on. Its tracing
  service is forbidden (Rule 4): `apps/ai-worker` sets `LANGSMITH_TRACING=false` and removes any LangSmith key
  from its environment as soon as the package is imported, and a test checks it. No LangSmith key exists.
- The Python `bullmq` package gives no licence in its metadata field; its classifier says MIT, as its
  repository does.
- Both models answered in well under two seconds for these small prompts. This says nothing yet about a real
  floor plan; that is what the eval harness of S13 measures.

## 5. Running them again

```
cd apps/ai-worker
uv sync
GROQ_API_KEY=... uv run python spikes/q39.py            # prints JSON; the key is never printed
uv run python spikes/bullmq_consume.py <queue> redis://127.0.0.1:56379   # with a TypeScript producer on the same queue
```
