#!/usr/bin/env bash
# S10 proof, run in CI: a real primary (data.yml) and a real standby (node-b/standby.yml) on one Docker network.
# Checks streaming replication, read-only standby, the lag metric Node A alerts on, filer.sync, and promotion.
# It cannot prove the WireGuard link or the x86 to ARM step; those are covered by the S12 drill on real nodes.
set -uo pipefail
cd "$(dirname "$0")/../compose"
ENVF="$PWD/node-a/dev.env.example"
A="docker compose --env-file $ENVF -p designos-repl-a -f node-a/data.yml"
export POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:18.6-bookworm}"
export NODE_A_WG_ADDR=postgres NODE_A_PG_PORT=5432 NODE_A_FILER_HOST=seaweedfs NODE_A_FILER_PORT=8888
export PGBACKREST_CONF=/dev/null POSTGRES_ALIAS=postgres-b SEAWEED_ALIAS=seaweedfs-b-alias WIREGUARD_ADDR=127.0.0.1
export REPLICATION_PASSWORD=dev-replication-pw POSTGRES_MONITOR_PASSWORD=dev-monitor-pw
export STANDBY_SHARED_BUFFERS=128MB STANDBY_PG_PORT=55434 FILER_B_PORT=58889 KUMA_PORT=53001
B="docker compose -p designos-repl-b -f node-b/standby.yml"
pass=0; failn=0
ok()   { echo "ok:   $1"; pass=$((pass+1)); }
bad()  { echo "FAIL: $1"; failn=$((failn+1)); }
wait_for() { # description, command, seconds
  local end=$((SECONDS+$3)); while [ $SECONDS -lt $end ]; do if eval "$2" >/dev/null 2>&1; then ok "$1"; return 0; fi; sleep 2; done; bad "$1"; return 1
}
cleanup() { if [ "${KEEP:-0}" != 1 ]; then $B down -v >/dev/null 2>&1; $A down -v >/dev/null 2>&1; docker network rm designos-net >/dev/null 2>&1; fi; }
trap cleanup EXIT
OWN="docker exec -e PGPASSWORD=dev-owner-pw"
psql_a() { $OWN designos-repl-a-postgres-1 psql -h 127.0.0.1 -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atc "$1"; }
psql_b() { $OWN designos-repl-b-postgres-standby-1 psql -h 127.0.0.1 -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atc "$1"; }

# data.yml creates designos-net; every other project joins it as an external network
out=$($A up -d --wait postgres seaweedfs 2>&1) || { bad "primary data stack starts"; echo "$out" | tail -30; $A ps -a; $A logs --tail 60 postgres seaweedfs; exit 1; }
ok "primary data stack starts"
psql_a "CREATE ROLE designos_monitor LOGIN PASSWORD 'dev-monitor-pw' NOSUPERUSER; GRANT pg_monitor TO designos_monitor; GRANT CONNECT ON DATABASE designos TO designos_monitor" >/dev/null && ok "monitoring role created on the primary"

$B up -d postgres-standby seaweedfs-b filer-sync postgres-exporter >/dev/null 2>&1
wait_for "standby becomes healthy after a base backup" "[ \"\$(docker inspect -f '{{.State.Health.Status}}' designos-repl-b-postgres-standby-1)\" = healthy ]" 180
[ "$(psql_b 'select pg_is_in_recovery()' 2>/dev/null)" = t ] && ok "standby is in recovery" || bad "standby is in recovery"
[ "$(psql_a "select count(*) from pg_stat_replication where state='streaming' and application_name <> ''")" -ge 1 ] 2>/dev/null && ok "primary reports a streaming standby" || bad "primary reports a streaming standby"
[ "$(psql_a "select active from pg_replication_slots where slot_name='node_b'")" = t ] && ok "replication slot node_b is active" || bad "replication slot node_b is active"

psql_a "CREATE TABLE public.repl_smoke(id int primary key, note text); INSERT INTO public.repl_smoke VALUES (1,'from primary')" >/dev/null
wait_for "a committed row appears on the standby" "[ \"\$(docker exec -e PGPASSWORD=dev-owner-pw designos-repl-b-postgres-standby-1 psql -h 127.0.0.1 -U designos_owner -d designos -Atc \"select note from public.repl_smoke where id=1\")\" = 'from primary' ]" 30
refused=$(psql_b "INSERT INTO public.repl_smoke VALUES (2,'must fail')" 2>&1 || true)
if echo "$refused" | grep -qi "read-only"; then ok "writes to the standby are refused"; else bad "writes to the standby are refused"; fi

# No `grep -q` on the metrics page: it stops reading at the first match, curl then fails to write the rest, and
# `pipefail` turns a found metric into a failure (seen in CI on 2026-10-09).
wait_for "lag metric is exported and near zero" "curl -fsS http://127.0.0.1:9187/metrics | grep -E '^pg_replication_lag_seconds(\{[^}]*\})? [0-9.e+-]+' | awk '{exit !(\$NF < 5)}'" 60
wait_for "standby flag metric is 1" "curl -fsS http://127.0.0.1:9187/metrics | grep -E '^pg_replication_is_standby(\{[^}]*\})? 1' >/dev/null" 30

# filer.sync: write through Node A's filer, read it back from Node B's
echo "hello from node a" | docker run --rm -i --network designos-net curlimages/curl:8.11.0 -fsS -F "file=@-;filename=hello.txt" http://seaweedfs:8888/smoke/ >/dev/null 2>&1 \
  && ok "file written through the primary's filer" || bad "file written through the primary's filer"
wait_for "filer.sync copies the file to the replica" "curl -fsS http://127.0.0.1:58889/smoke/hello.txt | grep -q 'hello from node a'" 90

# Promotion (the first step of failover.sh): the standby becomes writable and stops being a standby
psql_b "SELECT pg_promote(wait => true, wait_seconds => 30)" >/dev/null 2>&1
wait_for "promoted node accepts writes" "docker exec -e PGPASSWORD=dev-owner-pw designos-repl-b-postgres-standby-1 psql -h 127.0.0.1 -U designos_owner -d designos -Atc \"INSERT INTO public.repl_smoke VALUES (3,'after promotion')\"" 30
wait_for "standby flag metric drops to 0 after promotion" "curl -fsS http://127.0.0.1:9187/metrics | grep -E '^pg_replication_is_standby(\{[^}]*\})? 0' >/dev/null" 30

echo "---- $pass passed, $failn failed"
if [ "$failn" -gt 0 ]; then
  echo "---- diagnostics"; docker ps -a --format '{{.Names}} {{.Status}}'
  echo "--- exporter metrics"; curl -sS --max-time 5 http://127.0.0.1:9187/metrics 2>&1 | grep -E "^pg_(replication|up)|error|^# HELP pg_replication" | head -20
  for c in designos-repl-b-postgres-standby-1 designos-repl-b-filer-sync-1 designos-repl-b-postgres-exporter-1 designos-repl-a-postgres-1; do echo "--- $c"; docker logs --tail 40 $c 2>&1; done
  exit 1
fi
echo "REPLICATION SMOKE PASSED"
