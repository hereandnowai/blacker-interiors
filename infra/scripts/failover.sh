#!/usr/bin/env bash
# S12: make Node B the primary. Run ON NODE B, by a person, after deciding Node A is not coming back soon.
# A human decides; this script executes (ADR-0007: no automatic promotion, to avoid split-brain on a flaky home link).
#
#   failover.sh               refuses unless Node A is unreachable from two independent vantage points
#   failover.sh --force       skip that check (you have verified it yourself)
#   DRILL=1 failover.sh       same steps, recorded as a drill in platform.backup_runs
#
# Order matters: fence first (so no visitor can reach Node A), then promote, then start services, then take traffic.
# Settings come from FAILOVER_ENV (default /etc/designos/failover.env, sops-decrypted): see docs/runbooks/failover.md.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib-failover.sh"
load_env "${FAILOVER_ENV:-/etc/designos/failover.env}"
force=0; [ "${1:-}" = "--force" ] && force=1
need NODE_A_WG_ADDR CF_ACCOUNT_ID CF_TUNNEL_ID CF_API_TOKEN PLATFORM_URL IMAGE_TAG
B_ENV="${B_ENV:-/etc/designos/node-b.env}"
dcb() { docker compose --env-file "$B_ENV" "$@"; }
STANDBY=(dcb -p "${STANDBY_PROJECT:-designos-standby}" -f "$REPO/infra/compose/node-b/standby.yml")
FAILOVER=(dcb -p "${FAILOVER_PROJECT:-designos-failover}" -f "$REPO/infra/compose/node-b/failover.yml")
APP=(dcb -p "${APP_PROJECT:-designos-app}" -f "$REPO/infra/compose/node-a/app.yml")
EDGE=(dcb -p "${EDGE_PROJECT:-designos-edge}" -f "$REPO/infra/compose/node-a/edge.yml")
pg() { "${STANDBY[@]}" exec -T postgres-standby psql -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atq "$@"; }
export IMAGE_TAG

log "failover started on $(hostname) at $(date -u +%FT%TZ)${DRILL:+ (DRILL)}; log: $LOG"
notify "DesignOS failover started" "Node B is taking over${DRILL:+ (drill)}"

step "1. preflight"
[ "$(pg -c 'select pg_is_in_recovery()' 2>/dev/null)" = t ] || die "Node B's database is not a standby (already promoted? use failback.sh to return, or check the standby container)"
lag_bytes=$(pg -c "select coalesce(pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn()),0)::bigint" 2>/dev/null || echo "?")
log "standby has $lag_bytes bytes received but not yet replayed (they will be replayed before promotion)"
last_replay=$(pg -c "select coalesce(pg_last_xact_replay_timestamp()::text,'unknown')" 2>/dev/null)
log "last transaction replayed from Node A was committed at: $last_replay  (anything after this is lost: this is the real recovery point)"

step "2. confirm Node A is down from two vantage points"
wg_down=0; cf_down=0
if ! tcp_open "$NODE_A_WG_ADDR" "${NODE_A_PG_PORT:-5433}" 5 && ! ping -c 2 -W 2 "$NODE_A_WG_ADDR" >/dev/null 2>&1; then wg_down=1; fi
conns=$(tunnel_connections); [ "$conns" = 0 ] && cf_down=1
log "vantage 1, WireGuard from Node B: $([ $wg_down = 1 ] && echo 'Node A unreachable' || echo 'Node A REACHABLE')"
log "vantage 2, Cloudflare tunnel connectors: $([ "$conns" = -1 ] && echo 'could not ask Cloudflare' || echo "$conns connected")"
if [ $wg_down != 1 ] || [ $cf_down != 1 ]; then
  [ $force = 1 ] || die "Node A is not down from both vantage points. If only the WireGuard link is broken, fix that first: promoting now would split the brain. Use --force only after checking yourself."
  log "WARNING: continuing with --force"
fi

step "3. fence Node A: rotate the tunnel secret so no connector with the old token can serve traffic"
new_token=$(rotate_tunnel_secret) || die "could not rotate the tunnel secret (Cloudflare API). Without fencing, do not promote. Check CF_API_TOKEN permissions (Cloudflare Tunnel: Edit)."
[ -n "$new_token" ] || die "empty connector token"
log "tunnel secret rotated; Node A's old token is now invalid"

step "4. stop file replication from Node A and promote the database"
"${STANDBY[@]}" stop filer-sync >/dev/null 2>&1 || true
pg -c "select pg_promote(wait => true, wait_seconds => 120)" >/dev/null || die "promotion failed"
[ "$(pg -c 'select pg_is_in_recovery()')" = f ] || die "database still in recovery after promote"
log "Node B's database is now the primary"
# Resume WAL archiving into Node B's own repository, so backups and point-in-time recovery keep working while Node A is away.
if "${STANDBY[@]}" exec -T postgres-standby sh -c 'command -v pgbackrest >/dev/null && test -s /etc/pgbackrest/pgbackrest.conf'; then
  pg -c "ALTER SYSTEM SET archive_command = 'pgbackrest --stanza=designos archive-push %p'" -c "select pg_reload_conf()" >/dev/null && log "WAL archiving now targets the local repository"
fi
pg -c "CREATE TABLE IF NOT EXISTS public._failover_marker(at timestamptz); INSERT INTO public._failover_marker VALUES (now())" >/dev/null 2>&1 && log "write test on the new primary passed"

step "5. start valkey and the identity provider"
"${FAILOVER[@]}" up -d valkey keycloak >/dev/null || die "could not start valkey/keycloak"
kc_ready() { "${FAILOVER[@]}" exec -T keycloak bash -c 'exec 3<>/dev/tcp/127.0.0.1/9000 && printf "GET /health/ready HTTP/1.0\r\n\r\n" >&3 && head -1 <&3 | grep -q " 200"'; }
wait_until "keycloak is ready on the replicated database" 240 kc_ready || die "keycloak did not become ready"

if [ "${SKIP_APPS:-0}" != 1 ]; then
  step "6. start the application and the tunnel connector"
  "${APP[@]}" up -d api worker web >/dev/null || die "could not start the application containers (IMAGE_TAG=$IMAGE_TAG: is the arm64 image in the registry?)"
  TUNNEL_TOKEN="$new_token" "${EDGE[@]}" up -d cloudflared >/dev/null || die "could not start cloudflared"
  wait_until "the platform answers through Cloudflare at $PLATFORM_URL" 300 http_ok "$PLATFORM_URL" || die "the platform does not answer publicly; check cloudflared logs and the web container"
else
  log "SKIP_APPS=1: application and tunnel connector not started (simulation)"
fi

step "7. record and notify"
if [ -n "${DRILL:-}" ]; then
  pg -c "INSERT INTO platform.backup_runs(kind, started_at, finished_at, result, details) VALUES ('failover_drill', to_timestamp($T0), now(), 'ok', jsonb_build_object('seconds', extract(epoch from now())::bigint - $T0, 'direction', 'a_to_b'))" >/dev/null 2>&1 || log "could not record the drill row"
fi
finish_timings
notify "DesignOS: Node B is primary" "Failover complete in $(( $(date +%s) - T0 )) s. Recovery point: $last_replay. Next: keep Node A OFF until failback.sh."
log "DONE. Node A must stay off (or disconnected) until you run failback.sh from Node A."
log "Reminder: the tunnel secret was rotated outside OpenTofu. After failback run 'tofu apply' in infra/tofu/cloudflare (docs/runbooks/failover.md)."
exit 0
