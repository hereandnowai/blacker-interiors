# Model change log (Rule 3)

Every change to `config/ai-models.allowlist.json` is recorded here **before** it is implemented. CI compares the allow-list file with the JSON block of the **last** entry in this file and fails on any difference. Entries are append-only. Format: date, change, approved by, proposal link, resulting allow-list.

## 2026-10-04: initial approved allow-list; remove `gemma-4-31b-it`

- **Change:** remove `gemma-4-31b-it` from the allow-list and from every chain, config, prompt, test and doc. Approved allow-list: Groq `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`; Google AI Studio `gemma-4-26b-a4b-it`. Chains: floor plan Groq qwen (primary) > gemma-4-26b-a4b-it (fallback) > manual; text Groq gpt-oss-120b > Groq qwen > gemma-4-26b-a4b-it > feature hidden; moderation Groq qwen > gemma-4-26b-a4b-it > staff review; public visitors and client-portal users get Groq steps only, then manual / hidden / staff review. No cloud image model (Rule 2).
- **Reason:** `gemma-4-31b-it` is slower than `gemma-4-26b-a4b-it`.
- **Approved by:** Ruthran Raghavan, in session, 2026-10-04 (answer to Q38 and Q41).
- **Proposal:** none (owner-initiated change recorded directly).
- **Resulting allow-list:**

```json
{
  "providers": {
    "groq": { "models": ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"] },
    "google-ai-studio": { "models": ["gemma-4-26b-a4b-it"] }
  }
}
```
