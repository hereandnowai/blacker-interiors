#!/usr/bin/env bash
# S12 proof, run in CI: a full failover and failback on one machine, using the real scripts and real containers.
#   primary A + standby B  ->  A "dies"  ->  failover.sh  ->  writes on B  ->  A returns  ->  failback.sh  ->  A primary, B standby
# Cloudflare is replaced by scripts/mock-cloudflare-api.py. Not proven here: WireGuard, SSH to B, the application images,
# cloudflared against the real edge, and x86 to ARM replication. Those are covered by the timed drill on the real pair (docs/runbooks/failover.md).
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root/infra/compose"
TMP="$(mktemp -d)"; mkdir -p "$TMP/state"
export POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:18.6-bookworm}"
AP=designos-fo-a; BP=designos-fo-b; FP=designos-fo-f
PA=$AP-postgres-1; PB=$BP-postgres-standby-1
A_ENV="$PWD/node-a/dev.env.example"; B_ENV="$TMP/node-b.env"
cat >"$B_ENV" <<EOT
POSTGRES_IMAGE=$POSTGRES_IMAGE
NODE_A_WG_ADDR=postgres
NODE_A_PG_PORT=5432
NODE_A_FILER_HOST=seaweedfs
NODE_A_FILER_PORT=8888
REPLICATION_PASSWORD=dev-replication-pw
POSTGRES_MONITOR_PASSWORD=dev-monitor-pw
POSTGRES_ALIAS=postgres-b
SEAWEED_ALIAS=seaweedfs-b-alias
WIREGUARD_ADDR=127.0.0.1
PGBACKREST_CONF=/dev/null
STANDBY_PG_PORT=55434
STANDBY_SHARED_BUFFERS=128MB
FILER_B_PORT=58889
FILER_PORT=8888
FILER_GRPC_PORT=18888
PG_REPL_PORT=5433
KUMA_PORT=53001
KEYCLOAK_DB_PASSWORD=dev-keycloak-pw
AUTH_PUBLIC_URL=http://localhost:58081
EOT
CFPORT=58900
pass=0; failn=0
ok()  { echo "ok:   $1"; pass=$((pass+1)); }
bad() { echo "FAIL: $1"; failn=$((failn+1)); }
check() { if eval "$2" >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; }
wait_for() { local end=$((SECONDS+$3)); while [ $SECONDS -lt $end ]; do if eval "$2" >/dev/null 2>&1; then ok "$1"; return 0; fi; sleep 2; done; bad "$1"; return 1; }
A="docker compose --env-file $A_ENV -p $AP -f node-a/data.yml"
B="env IMAGE_TAG=ci docker compose --env-file $B_ENV -p $BP -f node-b/standby.yml"
F="env IMAGE_TAG=ci docker compose --env-file $B_ENV -p $FP -f node-b/failover.yml"
cleanup() {
  [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null
  if [ "${KEEP:-0}" != 1 ]; then $F down -v >/dev/null 2>&1; $B down -v >/dev/null 2>&1; $A down -v >/dev/null 2>&1
    docker rm -f designos-filer-reverse >/dev/null 2>&1; docker network rm designos-net >/dev/null 2>&1; rm -rf "$TMP"; fi
}
trap cleanup EXIT
pa() { docker exec -e PGPASSWORD=dev-owner-pw $PA psql -h 127.0.0.1 -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atq -c "$1"; }
pb() { docker exec -e PGPASSWORD=dev-owner-pw $PB psql -h 127.0.0.1 -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atq -c "$1"; }
start_mock() { [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null; python3 "$root/infra/scripts/mock-cloudflare-api.py" $CFPORT "$1" >"$TMP/cf.log" 2>&1 & MOCK_PID=$!; sleep 1; }
common_env() {
  export REPO="$root" STATE_DIR="$TMP/state" B_ENV="$B_ENV" IMAGE_TAG=ci B_IMAGE_TAG=ci SKIP_APPS=1 DRILL=1 \
    CF_API_BASE="http://127.0.0.1:$CFPORT/client/v4" CF_ACCOUNT_ID=acct CF_TUNNEL_ID=tun CF_API_TOKEN=drill-token PLATFORM_URL=http://127.0.0.1:1 \
    STANDBY_PROJECT=$BP B_STANDBY_PROJECT=$BP FAILOVER_PROJECT=$FP NODE_A_WG_ADDR=postgres NODE_A_PG_PORT=5432
}

# ---------- build the starting position: A primary with data, B streaming standby ----------
# data.yml creates designos-net; every other project joins it as an external network
out=$($A up -d --wait postgres seaweedfs 2>&1) || { bad "primary starts"; echo "$out" | tail -20; exit 1; }
for f in "$root"/packages/db/migrations/*.sql; do docker exec -i -e PGPASSWORD=dev-owner-pw $PA psql -h 127.0.0.1 -U designos_owner -d designos -v ON_ERROR_STOP=1 -q <"$f" >/dev/null 2>&1 || { bad "migration $(basename "$f")"; break; }; done
pa "CREATE ROLE designos_monitor LOGIN PASSWORD 'dev-monitor-pw'; GRANT pg_monitor TO designos_monitor" >/dev/null
pa "CREATE TABLE public.drill(id int primary key, note text); INSERT INTO public.drill VALUES (1,'before the outage')" >/dev/null
ok "primary A has data"
$B up -d postgres-standby seaweedfs-b filer-sync >/dev/null 2>&1
wait_for "standby B is healthy" "[ \"\$(docker inspect -f '{{.State.Health.Status}}' $PB)\" = healthy ]" 240
wait_for "row replicated to B" "[ \"\$(pb \"select note from public.drill where id=1\")\" = 'before the outage' ]" 60

common_env
# ---------- negative: Node A looks alive to Cloudflare, so failover must refuse ----------
start_mock 1
if bash "$root/infra/scripts/failover.sh" >"$TMP/fo-refuse.log" 2>&1; then bad "failover refuses while Cloudflare still sees a connector"; else ok "failover refuses while Cloudflare still sees a connector"; fi
check "B is still a standby after the refusal" "[ \"\$(pb 'select pg_is_in_recovery()')\" = t ]"
grep -q '"rotated": true' "$TMP/cf.log" && bad "no fencing happened during the refusal" || ok "no fencing happened during the refusal"

# ---------- the outage ----------
$A stop postgres seaweedfs >/dev/null 2>&1
docker network disconnect designos-net $PB >/dev/null 2>&1; docker network connect --alias postgres --alias postgres-b designos-net $PB >/dev/null 2>&1
start_mock 0
bash "$root/infra/scripts/failover.sh" >"$TMP/fo.log" 2>&1; rc=$?
[ $rc -eq 0 ] && ok "failover.sh completed" || { bad "failover.sh completed (exit $rc)"; tail -40 "$TMP/fo.log"; }
grep -E "^\s+[0-9a-z. ]+: [0-9]+s|total" "$TMP/fo.log" | head -12
check "B is now a primary" "[ \"\$(pb 'select pg_is_in_recovery()')\" = f ]"
check "data written before the outage survived" "[ \"\$(pb \"select note from public.drill where id=1\")\" = 'before the outage' ]"
check "tunnel secret was rotated (A fenced) before promotion" "grep -q '\"rotated\": true' $TMP/cf.log"
check "the drill was recorded" "[ \"\$(pb \"select count(*) from platform.backup_runs where kind='failover_drill' and details->>'direction'='a_to_b'\")\" = 1 ]"
check "keycloak runs on the promoted database" "$F ps --format '{{.Service}} {{.State}}' | grep -q 'keycloak running'"
if bash "$root/infra/scripts/failover.sh" >"$TMP/fo2.log" 2>&1; then bad "a second failover is refused"; else ok "a second failover is refused"; fi
pb "INSERT INTO public.drill VALUES (4,'written on B during the outage')" >/dev/null && ok "B accepts writes during the outage"
echo "written on B" | docker run --rm -i --network designos-net curlimages/curl:8.11.0 -fsS -F "file=@-;filename=outage.txt" http://seaweedfs-b:8888/drill/ >/dev/null 2>&1 && ok "file stored on B during the outage" || bad "file stored on B during the outage"

# ---------- Node A comes back ----------
$A start seaweedfs >/dev/null 2>&1
export A_ENV A_DATA_PROJECT=$AP NODE_B_WG_ADDR=postgres-b B_SH="bash -c" B_PG_HOST=postgres-b B_PG_PORT=5432 B_FILER=seaweedfs-b:8888 A_FILER=seaweedfs:8888 \
  B_REPO="$root" REPLICATION_PASSWORD=dev-replication-pw FILER_SYNC_SECONDS=25 DOCKER_NET=designos-net APP_PROJECT=designos-fo-app EDGE_PROJECT=designos-fo-edge
start_mock 0
bash "$root/infra/scripts/failback.sh" >"$TMP/fb-noflag.log" 2>&1 && bad "failback needs the explicit wipe flag" || ok "failback needs the explicit wipe flag"
bash "$root/infra/scripts/failback.sh" --wipe-node-a-data >"$TMP/fb2.log" 2>&1; rc=$?
[ $rc -eq 0 ] && ok "failback.sh completed" || { bad "failback.sh completed (exit $rc)"; tail -50 "$TMP/fb2.log"; }
grep -E "^\s+[0-9a-z. ]+: [0-9]+s|total" "$TMP/fb2.log" | head -14
check "A is the primary again" "[ \"\$(pa 'select pg_is_in_recovery()')\" = f ]"
check "the row written on B during the outage is on A" "[ \"\$(pa \"select note from public.drill where id=4\")\" = 'written on B during the outage' ]"
check "the file written on B during the outage is on A" "curl -fsS http://127.0.0.1:58888/drill/outage.txt | grep -q 'written on B'"
wait_for "B is a streaming standby of A" "[ \"\$(pa \"select count(*) from pg_stat_replication where state='streaming'\")\" -ge 1 ]" 120
pa "INSERT INTO public.drill VALUES (5,'after failback')" >/dev/null && ok "A accepts writes after failback"
wait_for "that write reaches B" "[ \"\$(pb \"select note from public.drill where id=5\")\" = 'after failback' ]" 60
check "B is read-only again" "[ \"\$(pb 'select pg_is_in_recovery()')\" = t ]"
check "both drills were recorded" "[ \"\$(pa \"select count(*) from platform.backup_runs where kind='failover_drill'\")\" -ge 2 ]"

echo "---- $pass passed, $failn failed"
if [ "$failn" -gt 0 ]; then
  echo "---- diagnostics"; docker ps -a --format '{{.Names}} {{.Status}}'
  for f in fo-refuse fo fb2; do echo "--- $f.log"; tail -40 "$TMP/$f.log" 2>/dev/null; done
  echo "--- mock cloudflare"; tail -20 "$TMP/cf.log"
  for c in $PA $PB; do echo "--- $c"; docker logs --tail 25 $c 2>&1; done
  exit 1
fi
echo "FAILOVER DRILL SMOKE PASSED"
