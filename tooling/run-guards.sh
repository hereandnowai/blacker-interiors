#!/usr/bin/env bash
# Runs every rule guard. Used by lefthook (pre-commit, pre-push) and CI.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
rc=0
for s in check-allowlist scan-model-ids scan-ai-imports check-langsmith check-hostnames check-licences check-schema-freshness check-cross-arch-sql; do
  echo "== $s"; bash "tooling/$s.sh" || rc=1
done
echo "== gitleaks"
if command -v gitleaks >/dev/null 2>&1; then
  if [ "${GUARD_MODE:-full}" = staged ]; then
    # pre-commit: only what is about to be committed (fast); CI and pre-push scan the whole tree
    gitleaks git --staged --no-banner --redact --config .gitleaks.toml || rc=1
  else
    gitleaks dir . --no-banner --redact --config .gitleaks.toml || rc=1
  fi
else echo "gitleaks not installed (install: brew install gitleaks)"; rc=1; fi
[ $rc -eq 0 ] && echo "ALL GUARDS PASSED" || echo "GUARDS FAILED"
exit $rc
