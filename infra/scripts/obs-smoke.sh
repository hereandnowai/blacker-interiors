#!/usr/bin/env bash
# End-to-end proof of the observability pipeline. Starts Postgres/Valkey and the observability stack (without GlitchTip),
# runs the real API and worker on the host, and checks: scraping, loaded rules, trace-derived metrics, backup metrics,
# alert delivery to ntfy, log shipping to Loki, and Grafana provisioning. KEEP=1 leaves the stack running.
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root/infra/compose/node-a"
LOG_DIR="${LOG_DIR:-$root/.dev-logs}"; mkdir -p "$LOG_DIR"
export OBS_SECRETS_DIR; OBS_SECRETS_DIR="$(bash "$root/infra/scripts/obs-dev-secrets.sh")"
C="docker compose --env-file dev.env.example -p designos-obs -f data.yml -f obs.yml -f obs.smoke.yml"
pass=0; failn=0
ok() { echo "ok:   $1"; pass=$((pass + 1)); }
bad() { echo "FAIL: $1"; failn=$((failn + 1)); }
wait_for() { # description, command, timeout seconds
  for _ in $(seq 1 "$3"); do eval "$2" >/dev/null 2>&1 && { ok "$1"; return 0; }; sleep 1; done
  bad "$1"; return 1
}
prom() { curl -fsS "http://127.0.0.1:${PROM_PORT:-59090}/api/v1/query" --data-urlencode "query=$1"; }
prom_has() { prom "$1" | python3 -c "import sys,json; d=json.load(sys.stdin); sys.exit(0 if d['status']=='success' and d['data']['result'] else 1)"; }
cleanup() {
  [ -n "${API_PID:-}" ] && kill "$API_PID" 2>/dev/null; [ -n "${WORKER_PID:-}" ] && kill "$WORKER_PID" 2>/dev/null
  if [ "${KEEP:-0}" != 1 ]; then $C down -v >/dev/null 2>&1; fi
}
trap cleanup EXIT

bash "$root/infra/scripts/dev-up.sh" | tail -1
set -a; . "$root/infra/scripts/dev-env.sh"; set +a
(cd "$root/packages/db" && pnpm exec tsx src/migrate.ts >/dev/null && DATABASE_URL_PLATFORM="$DATABASE_URL_PLATFORM" pnpm exec tsx src/seed.ts >/dev/null)
bash "$root/infra/scripts/ensure-obs-roles.sh"

services="docker-socket-proxy prometheus alertmanager node-exporter postgres-exporter loki alloy otel-collector grafana ntfy"
$C up -d $services >/dev/null || { echo "compose up failed"; $C logs --tail 40; exit 1; }

# ntfy: create an admin user and token, hand the token to Alertmanager, then (re)start it
wait_for "ntfy answers health checks" "curl -fsS http://127.0.0.1:${NTFY_PORT:-58081}/v1/health" 60
docker exec -e NTFY_PASSWORD=smoke-password-123 designos-obs-ntfy-1 ntfy user add --role=admin smoke >/dev/null 2>&1 || true
NTFY_TOKEN="$(docker exec designos-obs-ntfy-1 ntfy token add smoke 2>&1 | grep -o 'tk_[a-z0-9]*' | head -1)"
if [ -n "$NTFY_TOKEN" ]; then printf '%s' "$NTFY_TOKEN" > "$OBS_SECRETS_DIR/ntfy_token"; ok "ntfy token created"; else bad "ntfy token created"; fi
$C restart alertmanager >/dev/null 2>&1

# real application processes (host), shipping spans to the collector and exposing metrics to Prometheus
export API_PORT=3001 OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 EXTRA_PLATFORM_HOSTS=localhost WORKER_METRICS_HOST=0.0.0.0 WORKER_METRICS_PORT=9465
(cd "$root/apps/api" && exec pnpm exec tsx src/main.ts) >"$LOG_DIR/smoke-api.log" 2>&1 & API_PID=$!
(cd "$root/apps/worker" && exec pnpm exec tsx src/main.ts) >"$LOG_DIR/smoke-worker.log" 2>&1 & WORKER_PID=$!
wait_for "API is up" "curl -fsS http://127.0.0.1:3001/healthz" 90
wait_for "prometheus is ready" "curl -fsS http://127.0.0.1:${PROM_PORT:-59090}/-/ready" 90
for _ in 1 2 3 4 5; do curl -s -o /dev/null -H "Host: localhost" http://127.0.0.1:3001/t/nope/me; done

wait_for "prometheus scrapes the API (request counter present)" "prom_has 'designos_api_http_requests_total{status_class=\"4xx\"}'" 90
wait_for "prometheus scrapes the worker (queue gauge present)" "prom_has 'designos_worker_queue_jobs'" 90
wait_for "node exporter is scraped" "prom_has 'up{job=\"node\"} == 1'" 60
wait_for "postgres exporter is scraped" "prom_has 'pg_up{job=\"postgres\"} == 1'" 60
wait_for "trace-derived metrics arrive via the collector (spanmetrics)" "prom_has 'traces_span_metrics_calls_total'" 90

docker exec -e PGPASSWORD=dev-owner-pw designos-data-postgres-1 psql -h 127.0.0.1 -U designos_owner -d designos -Atc "INSERT INTO platform.backup_runs(kind, finished_at, result) VALUES ('full', now(), 'ok')" >/dev/null
wait_for "backup status metric is exported from the database" "prom_has 'designos_backup_last_success_timestamp_seconds{kind=\"full\"}'" 90

rules=$(curl -fsS "http://127.0.0.1:${PROM_PORT:-59090}/api/v1/rules" | python3 -c "import sys,json; print(sum(len(g['rules']) for g in json.load(sys.stdin)['data']['groups']))")
[ "${rules:-0}" -ge 15 ] && ok "alert rules loaded ($rules)" || bad "alert rules loaded (${rules:-0})"

# alert path: Alertmanager -> ntfy (built-in Alertmanager template, bearer token)
docker exec designos-obs-alertmanager-1 amtool alert add --alertmanager.url=http://localhost:9093 alertname=SmokeTest severity=critical job=smoke --annotation=summary="smoke test alert" >/dev/null 2>&1
wait_for "alert reaches the ntfy topic" "curl -fsS -H 'Authorization: Bearer $NTFY_TOKEN' 'http://127.0.0.1:${NTFY_PORT:-58081}/designos-alerts/json?poll=1&since=all' | grep -q SmokeTest" 120

# grafana: health, provisioned datasources and the dashboard
GRAF="http://admin:$(cat "$OBS_SECRETS_DIR/grafana_admin_password")@127.0.0.1:${GRAFANA_PORT:-53000}"
wait_for "grafana is healthy" "curl -fsS http://127.0.0.1:${GRAFANA_PORT:-53000}/api/health" 90
wait_for "grafana provisioned the dashboard" "curl -fsS '$GRAF/api/search?query=DesignOS' | grep -q designos-overview" 60
wait_for "grafana provisioned both datasources" "curl -fsS '$GRAF/api/datasources' | python3 -c \"import sys,json; n={d['uid'] for d in json.load(sys.stdin)}; sys.exit(0 if {'prometheus','loki'} <= n else 1)\"" 60
wait_for "grafana can query prometheus through its datasource" "curl -fsS -G '$GRAF/api/datasources/proxy/uid/prometheus/api/v1/query' --data-urlencode 'query=up' | grep -q success" 60
wait_for "container logs reach loki (via alloy)" "curl -fsS -G '$GRAF/api/datasources/proxy/uid/loki/loki/api/v1/query_range' --data-urlencode 'query={service=~\".+\"}' --data-urlencode 'limit=5' | python3 -c \"import sys,json; d=json.load(sys.stdin); sys.exit(0 if d['data']['result'] else 1)\"" 120

echo "---- $pass passed, $failn failed"
if [ "$failn" -gt 0 ]; then
  echo "---- diagnostics"; $C ps; echo "--- span metric names seen by prometheus"; prom 'count by (__name__) ({__name__=~".*(span|calls|duration).*"})' | head -c 1500; echo; $C logs --tail 25 prometheus alertmanager alloy otel-collector 2>&1 | tail -80
  echo "--- api log"; tail -20 "$LOG_DIR/smoke-api.log"; echo "--- worker log"; tail -20 "$LOG_DIR/smoke-worker.log"
  exit 1
fi
