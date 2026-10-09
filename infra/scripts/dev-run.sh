#!/usr/bin/env bash
# Starts the API, the worker and the web app in the background for local development and end-to-end tests.
# Logs: $LOG_DIR/api.log, $LOG_DIR/worker.log and $LOG_DIR/web.log. Stop with: infra/scripts/dev-run.sh stop
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; LOG_DIR="${LOG_DIR:-$root/.dev-logs}"; mkdir -p "$LOG_DIR"
if [ "${1:-}" = stop ]; then pkill -f "tsx src/main.ts" 2>/dev/null || true; pkill -f "next dev" 2>/dev/null || true; pkill -f "next-server" 2>/dev/null || true; echo stopped; exit 0; fi
# shellcheck disable=SC1091
source "$root/infra/scripts/dev-env.sh"
(cd "$root/packages/db" && pnpm exec tsx src/migrate.ts >/dev/null && DATABASE_URL_PLATFORM="$DATABASE_URL_PLATFORM" pnpm exec tsx src/seed.ts >/dev/null)
(cd "$root/apps/api" && nohup pnpm exec tsx src/main.ts >"$LOG_DIR/api.log" 2>&1 </dev/null &)
for _ in $(seq 1 60); do curl -fsS -o /dev/null http://127.0.0.1:3401/healthz 2>/dev/null && break; sleep 1; done
curl -fsS http://127.0.0.1:3401/healthz >/dev/null || { echo "API did not start"; tail -30 "$LOG_DIR/api.log"; exit 1; }
# The worker runs queued jobs (CSV imports) and the reminder sweep. It has no port to ask, so wait for its own
# "worker started" line.
: >"$LOG_DIR/worker.log"
(cd "$root/apps/worker" && nohup pnpm exec tsx src/main.ts >>"$LOG_DIR/worker.log" 2>&1 </dev/null &)
for _ in $(seq 1 40); do grep -q "worker started" "$LOG_DIR/worker.log" && break; sleep 1; done
grep -q "worker started" "$LOG_DIR/worker.log" || { echo "worker did not start"; tail -30 "$LOG_DIR/worker.log"; exit 1; }
if [ "${WEB_MODE:-dev}" = start ]; then
  (cd "$root/apps/web" && nohup pnpm exec next start -p 3400 >"$LOG_DIR/web.log" 2>&1 </dev/null &)
else
  (cd "$root/apps/web" && nohup pnpm exec next dev --webpack -p 3400 >"$LOG_DIR/web.log" 2>&1 </dev/null &)
fi
for _ in $(seq 1 120); do curl -fsS -o /dev/null http://localhost:3400/ 2>/dev/null && break; sleep 1; done
curl -fsS -o /dev/null http://localhost:3400/ || { echo "web did not start"; tail -40 "$LOG_DIR/web.log"; exit 1; }
echo "api http://127.0.0.1:3401 web http://localhost:3400 (worker running; logs in $LOG_DIR)"
