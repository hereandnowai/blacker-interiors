#!/usr/bin/env bash
# S12: return the primary role to Node A after a failover. Run ON NODE A once its hardware and the WireGuard link are healthy.
#
#   failback.sh --wipe-node-a-data          rebuild A as a standby of B, then switch the roles in a short maintenance window
#   failback.sh --wipe-node-a-data --prepare-only    stop after A is a healthy standby (no downtime); switch later
#
# The flag is mandatory because Node A's old database directory is DELETED: after a failover it is behind Node B and has
# diverged, so keeping it would risk resurrecting stale data. Node B's data is the truth.
# Downtime is only phase 2 (stop writes on B, let A catch up, promote A): normally well under five minutes.
# Settings: FAILBACK_ENV (default /etc/designos/failback.env, sops-decrypted). B_SH is the command that runs a shell on Node B.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib-failover.sh"
load_env "${FAILBACK_ENV:-/etc/designos/failback.env}"
wipe=0; prepare_only=0
for a in "$@"; do case "$a" in --wipe-node-a-data) wipe=1;; --prepare-only) prepare_only=1;; *) die "unknown option $a";; esac; done
[ $wipe = 1 ] || die "refusing to run without --wipe-node-a-data (it deletes Node A's old database directory; read the header of this script)"
need NODE_B_WG_ADDR CF_ACCOUNT_ID CF_TUNNEL_ID CF_API_TOKEN PLATFORM_URL IMAGE_TAG REPLICATION_PASSWORD POSTGRES_IMAGE
B_SH="${B_SH:-ssh -o BatchMode=yes -o ConnectTimeout=10 ubuntu@$NODE_B_WG_ADDR}"
A_ENV="${A_ENV:-/etc/designos/node-a.env}"; B_ENV="${B_ENV:-/etc/designos/node-b.env}"; B_REPO="${B_REPO:-$REPO}"
A_DATA_PROJECT="${A_DATA_PROJECT:-designos-data}"; B_STANDBY_PROJECT="${B_STANDBY_PROJECT:-designos-standby}"
B_PG_HOST="${B_PG_HOST:-$NODE_B_WG_ADDR}"; B_PG_PORT="${B_PG_PORT:-5433}"
B_FILER="${B_FILER:-$NODE_B_WG_ADDR:${FILER_PORT:-8888}}"; A_FILER="${A_FILER:-${A_FILER_HOST:-seaweedfs}:8888}"
NET="${DOCKER_NET:-designos-net}"
export IMAGE_TAG

dca()  { docker compose --env-file "$A_ENV" "$@"; }
A_DATA=(dca -p "$A_DATA_PROJECT" -f "$REPO/infra/compose/node-a/data.yml")
A_AUTH=(dca -p "$A_DATA_PROJECT" -f "$REPO/infra/compose/node-a/data.yml" -f "$REPO/infra/compose/node-a/auth.yml")
A_APP=(dca -p "${APP_PROJECT:-designos-app}" -f "$REPO/infra/compose/node-a/app.yml")
A_EDGE=(dca -p "${EDGE_PROJECT:-designos-edge}" -f "$REPO/infra/compose/node-a/edge.yml")
on_b() { $B_SH "$1"; }
bc="env IMAGE_TAG=${B_IMAGE_TAG:-$IMAGE_TAG-arm64} docker compose --env-file $B_ENV"
bstandby="$bc -p $B_STANDBY_PROJECT -f $B_REPO/infra/compose/node-b/standby.yml"
bfailover="$bc -p ${FAILOVER_PROJECT:-designos-failover} -f $B_REPO/infra/compose/node-b/failover.yml"
bapp="$bc -p ${APP_PROJECT:-designos-app} -f $B_REPO/infra/compose/node-a/app.yml"
bedge="$bc -p ${EDGE_PROJECT:-designos-edge} -f $B_REPO/infra/compose/node-a/edge.yml"
pgb() { on_b "$bstandby exec -T postgres-standby psql -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atq -c \"$1\""; }
pga() { "${A_DATA[@]}" exec -T postgres psql -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atq -c "$1"; }

log "failback started on $(hostname) at $(date -u +%FT%TZ); log: $LOG"
notify "DesignOS failback started" "Returning the primary role to Node A"

step "1. preflight: Node B must be the primary and reachable"
[ "$(pgb 'select pg_is_in_recovery()' 2>/dev/null)" = f ] || die "Node B's database is not a primary: nothing to fail back (or B is unreachable: check WireGuard and B_SH)"
tcp_open "$NODE_B_WG_ADDR" "$B_PG_PORT" 5 || log "note: cannot open $NODE_B_WG_ADDR:$B_PG_PORT from here; the base backup will fail unless this is a test network"
pgb "select pg_create_physical_replication_slot('node_a') where not exists (select 1 from pg_replication_slots where slot_name='node_a')" >/dev/null || die "could not create the node_a slot on Node B"

step "2. stop Node A's services and delete its old database directory"
"${A_APP[@]}" down >/dev/null 2>&1 || true
"${A_EDGE[@]}" down >/dev/null 2>&1 || true
"${A_AUTH[@]}" stop keycloak >/dev/null 2>&1 || true
"${A_DATA[@]}" stop postgres >/dev/null 2>&1 || true
"${A_DATA[@]}" rm -f postgres >/dev/null 2>&1 || true
docker volume rm "${A_DATA_PROJECT}_pgdata" >/dev/null 2>&1 || log "note: no old pgdata volume to remove"

step "3. rebuild Node A as a standby of Node B (base backup over WireGuard)"
docker run --rm --user root --network "$NET" -e PGPASSWORD="$REPLICATION_PASSWORD" -v "${A_DATA_PROJECT}_pgdata:/var/lib/postgresql" \
  --entrypoint bash "$POSTGRES_IMAGE" -c "
    set -e; D=/var/lib/postgresql/18/docker; mkdir -p \$D; chown -R postgres:postgres /var/lib/postgresql; chmod 700 \$D
    gosu postgres pg_basebackup -h '$B_PG_HOST' -p '$B_PG_PORT' -U replicator -D \$D -X stream -S node_a -R --checkpoint=fast --no-password" \
  || die "base backup from Node B failed"
"${A_DATA[@]}" up -d --wait postgres >/dev/null 2>&1 || die "Node A's database did not start as a standby"
[ "$(pga 'select pg_is_in_recovery()')" = t ] || die "Node A's database is not in recovery after the rebuild"
catch_up() { [ "$(pga "select coalesce(pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn()),1)::bigint")" = 0 ]; }
wait_until "Node A has replayed everything it received" 300 catch_up || die "Node A did not catch up"
log "Node A is a healthy standby of Node B. Writes still go to Node B."
if [ $prepare_only = 1 ]; then finish_timings; log "--prepare-only: stopping here. Run again later without it... (the rebuild above is repeatable)"; exit 0; fi

step "4. maintenance window: stop writes on Node B"
notify "DesignOS maintenance" "Switching the primary role back to Node A. Expect a short interruption."
on_b "$bapp stop api worker web" >/dev/null 2>&1 || true
on_b "$bedge stop cloudflared" >/dev/null 2>&1 || true
on_b "$bfailover stop keycloak" >/dev/null 2>&1 || true
if [ "${SKIP_FILES:-0}" != 1 ]; then
  log "copying files written on Node B back to Node A for ${FILER_SYNC_SECONDS:-60} s"
  docker rm -f designos-filer-reverse >/dev/null 2>&1
  # Node A's object store may have just been started: wait until its HTTP and gRPC ports accept connections.
  a_host="${A_FILER%%:*}"
  a_filer_up() { docker run --rm --network "$NET" --entrypoint bash "$POSTGRES_IMAGE" -c "exec 3<>/dev/tcp/$a_host/8888 && exec 4<>/dev/tcp/$a_host/18888"; }
  wait_until "Node A's object store accepts connections" 120 a_filer_up || log "WARNING: Node A's object store is not reachable; files written during the outage may be missing on Node A"
  docker run -d --name designos-filer-reverse --network "$NET" "${SEAWEED_IMAGE:-chrislusf/seaweedfs:4.48}" filer.sync -a="$B_FILER" -b="$A_FILER" -a.filerProxy -isActivePassive >/dev/null \
    && { sleep "${FILER_SYNC_SECONDS:-60}"; log "reverse file sync output:"; docker logs --tail 40 designos-filer-reverse 2>&1 | while read -r l; do log "  $l"; done; docker rm -f designos-filer-reverse >/dev/null 2>&1; } || log "WARNING: reverse file sync could not start; files written during the outage may be missing on Node A"
fi

step "5. fence Node B and let Node A catch up completely"
new_token=$(rotate_tunnel_secret) || die "could not rotate the tunnel secret; Node B is stopped but still primary. Re-run, or restart B's services."
pgb "checkpoint" >/dev/null; pgb "select pg_switch_wal()" >/dev/null
final_lsn=$(pgb "select pg_current_wal_lsn()")
on_b "$bstandby stop postgres-standby" >/dev/null || die "could not stop Node B's database"
a_has_all() { [ "$(pga "select (pg_wal_lsn_diff(pg_last_wal_receive_lsn(), '$final_lsn') >= 0)::text")" = true ]; }
wait_until "Node A received WAL up to $final_lsn" 120 a_has_all || die "Node A is missing WAL from Node B; Node B's database is stopped and intact: restart it ('$bstandby start postgres-standby') and investigate"

step "6. promote Node A"
pga "select pg_promote(wait => true, wait_seconds => 120)" >/dev/null || die "promotion of Node A failed"
[ "$(pga 'select pg_is_in_recovery()')" = f ] || die "Node A is still in recovery"
pga "select pg_create_physical_replication_slot('node_b') where not exists (select 1 from pg_replication_slots where slot_name='node_b')" >/dev/null
log "Node A is the primary again"

step "7. rebuild Node B as a standby of Node A"
on_b "$bstandby stop filer-sync" >/dev/null 2>&1 || true
on_b "$bstandby rm -f postgres-standby" >/dev/null 2>&1 || true
on_b "docker volume rm ${B_STANDBY_PROJECT}_pgdata" >/dev/null 2>&1 || true
on_b "$bstandby up -d postgres-standby filer-sync" >/dev/null || die "could not start Node B's standby"
b_streaming() { [ "$(pga "select count(*) from pg_stat_replication where state='streaming'")" -ge 1 ]; }
wait_until "Node B streams from Node A again" 300 b_streaming || die "Node B did not rejoin as a standby"

if [ "${SKIP_APPS:-0}" != 1 ]; then
  step "8. start services on Node A and take traffic"
  "${A_AUTH[@]}" up -d keycloak >/dev/null || die "could not start keycloak on Node A"
  "${A_APP[@]}" up -d api worker web >/dev/null || die "could not start the application on Node A"
  TUNNEL_TOKEN="$new_token" "${A_EDGE[@]}" up -d cloudflared >/dev/null || die "could not start cloudflared on Node A"
  wait_until "the platform answers through Cloudflare at $PLATFORM_URL" 300 http_ok "$PLATFORM_URL" || die "the platform does not answer publicly"
  on_b "$bfailover down; $bapp down; $bedge down" >/dev/null 2>&1 || true
else
  log "SKIP_APPS=1: application and tunnel connector not started (simulation)"
fi

step "9. record and verify"
if [ -n "${DRILL:-}" ]; then
  pga "INSERT INTO platform.backup_runs(kind, started_at, finished_at, result, details) VALUES ('failover_drill', to_timestamp($T0), now(), 'ok', jsonb_build_object('seconds', extract(epoch from now())::bigint - $T0, 'direction', 'b_to_a'))" >/dev/null 2>&1 || log "could not record the drill row"
fi
finish_timings
notify "DesignOS: Node A is primary again" "Failback complete in $(( $(date +%s) - T0 )) s."
log "DONE. Now run 'tofu apply' in infra/tofu/cloudflare so OpenTofu's tunnel secret matches Cloudflare again, then take a full backup (infra/scripts/backup-run.sh full)."
exit 0
