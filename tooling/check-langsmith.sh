#!/usr/bin/env bash
# Rule 4: LangSmith is forbidden. Fail on any tracing variable set to a truthy value or any LangSmith API key, anywhere except docs.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
hits=$(git ls-files | grep -vE '^tooling/fixtures/|^docs/|\.md$|^tooling/check-langsmith\.sh$' | xargs -r grep -nE '(LANGSMITH_TRACING|LANGCHAIN_TRACING_V2)\s*[:=]\s*["'"'"']?(true|1|yes)|LANGSMITH_API_KEY\s*[:=]\s*["'"'"']?\S|LANGCHAIN_API_KEY\s*[:=]\s*["'"'"']?\S|api\.smith\.langchain\.com' 2>/dev/null | grep -v 'langsmith-check-exempt' || true)
if [ -n "$hits" ]; then echo "LANGSMITH CHECK FAILED:"; echo "$hits"; exit 1; fi
echo "langsmith check ok"
