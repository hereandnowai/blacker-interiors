#!/usr/bin/env bash
# Rule 1 and 4: no AI SDK or framework other than LangChain integration packages; no forbidden provider hostnames.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
fail=0
py_pat='^\s*(from|import)\s+(groq|google\.genai|google\.generativeai|openai|anthropic|llama_index|vertexai|cohere|mistralai|together|replicate|langgraph|langsmith|haystack|dspy)\b'
ts_pat='(from\s+["'"'"'](ai|@ai-sdk/[^"'"'"']+|@google/genai|@google/generative-ai|groq-sdk|openai|@anthropic-ai/[^"'"'"']+|llamaindex|@genkit-ai/[^"'"'"']+|langchain|@langchain/[^"'"'"']+)["'"'"'])|require\(["'"'"'](ai|@ai-sdk/|@google/genai|groq-sdk|openai|@anthropic-ai/|llamaindex|@genkit-ai/|langchain)'
pkg_pat='"(ai|@ai-sdk/[^"]+|@google/genai|@google/generative-ai|groq-sdk|openai|@anthropic-ai/[^"]+|llamaindex|@genkit-ai/[^"]+|langchain|@langchain/[^"]+)"\s*:'
host_pat='openrouter\.ai|api\.openai\.com|api\.anthropic\.com|api\.together\.xyz|api\.replicate\.com|api\.fireworks\.ai|api\.mistral\.ai|api\.cohere\.|generativelanguage\.googleapis\.com/v1beta/files'
files=$(git ls-files | grep -v "^tooling/fixtures/")
hits=$(echo "$files" | grep -E '\.py$' | xargs -r grep -nE "$py_pat" 2>/dev/null | grep -v 'allowlist-exempt' || true)
[ -n "$hits" ] && { echo "BANNED PYTHON IMPORTS:"; echo "$hits"; fail=1; }
hits=$(echo "$files" | grep -E '\.(ts|tsx|js|mjs|cjs)$' | xargs -r grep -nE "$ts_pat" 2>/dev/null | grep -v 'allowlist-exempt' || true)
[ -n "$hits" ] && { echo "BANNED TS IMPORTS:"; echo "$hits"; fail=1; }
hits=$(echo "$files" | grep -E 'package\.json$' | xargs -r grep -nE "$pkg_pat" 2>/dev/null || true)
[ -n "$hits" ] && { echo "BANNED NPM PACKAGES:"; echo "$hits"; fail=1; }
hits=$(echo "$files" | grep -vE '^docs/|\.md$' | xargs -r grep -nEi "$host_pat" 2>/dev/null | grep -v 'allowlist-exempt' || true)
[ -n "$hits" ] && { echo "FORBIDDEN AI PROVIDER HOSTNAMES:"; echo "$hits"; fail=1; }
[ $fail -eq 0 ] && echo "ai-import scan ok"
exit $fail
