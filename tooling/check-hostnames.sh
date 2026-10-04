#!/usr/bin/env bash
# PRD 5 / 12.3: no hostname hardcoded outside config examples, infra templates and docs.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
hits=$(git ls-files | grep -vE '^tooling/fixtures/|^docs/|\.md$|^infra/|\.env\.example$|^tooling/check-hostnames\.sh$' | xargs -r grep -nE 'ruthranraghavan\.com|blackerinteriors\.com' 2>/dev/null || true)
if [ -n "$hits" ]; then echo "HARDCODED HOSTNAMES:"; echo "$hits"; exit 1; fi
echo "hostname check ok"
