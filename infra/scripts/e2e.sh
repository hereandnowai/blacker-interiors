#!/usr/bin/env bash
# End-to-end run: stack (Postgres, Valkey, Keycloak) + API + worker + web + Playwright. Everything in one process tree so that
# nothing is left running and a failure prints the server logs. Locally set KC_HOME to use a native Keycloak.
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; export LOG_DIR="${LOG_DIR:-$root/.dev-logs}"; mkdir -p "$LOG_DIR"
bash "$root/infra/scripts/dev-stack.sh" || exit 1
# shellcheck disable=SC1091
source "$root/infra/scripts/dev-env.sh"
if [ "${WEB_MODE:-dev}" = start ]; then (cd "$root" && pnpm --filter @designos/web run build) || exit 1; fi
bash "$root/infra/scripts/dev-run.sh" stop >/dev/null 2>&1
bash "$root/infra/scripts/dev-run.sh" || { tail -40 "$LOG_DIR/api.log" "$LOG_DIR/web.log" 2>/dev/null; exit 1; }
# shellcheck disable=SC1091
source "$root/infra/scripts/dev-env.sh"
(cd "$root/apps/web" && pnpm exec playwright test "$@")
status=$?
if [ $status -ne 0 ]; then
  for name in api worker web; do echo "--- $name log (tail)"; tail -25 "$LOG_DIR/$name.log" 2>/dev/null; done
fi
bash "$root/infra/scripts/dev-run.sh" stop >/dev/null 2>&1
exit $status
