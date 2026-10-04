#!/bin/bash
# Node B hot standby (ADR-0007). First start: take a base backup from the primary over WireGuard using the
# replication slot `node_b`, which also writes standby.signal and primary_conninfo (-R). Later starts just run.
# If a pgBackRest configuration is mounted, WAL the primary has already recycled is fetched from the repository
# (restore_command), which is the safety net when the standby has been offline longer than the slot allows.
set -euo pipefail
: "${PRIMARY_HOST:?address of the primary on the WireGuard network}"
: "${REPLICATION_PASSWORD:?}"
export PGDATA="${PGDATA:-/var/lib/postgresql/18/docker}"

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "standby: no data directory, taking a base backup from ${PRIMARY_HOST}:${PRIMARY_PORT:-5432}"
  mkdir -p "$PGDATA" && chown -R postgres:postgres "$(dirname "$PGDATA")" && chmod 700 "$PGDATA"
  for attempt in $(seq 1 30); do
    if PGPASSWORD="$REPLICATION_PASSWORD" gosu postgres pg_basebackup \
         -h "$PRIMARY_HOST" -p "${PRIMARY_PORT:-5432}" -U replicator -D "$PGDATA" \
         -X stream -S node_b -R --checkpoint=fast --no-password; then
      break
    fi
    echo "standby: primary not ready (attempt $attempt), retrying in 5 s"; rm -rf "${PGDATA:?}"/* "${PGDATA:?}"/.[!.]* 2>/dev/null || true; sleep 5
    [ "$attempt" -lt 30 ] || { echo "standby: gave up waiting for the primary" >&2; exit 1; }
  done
fi

extra=()
if [ -f /etc/pgbackrest/pgbackrest.conf ]; then
  extra+=(-c "restore_command=pgbackrest --stanza=${PGBACKREST_STANZA:-designos} archive-get %f \"%p\"")
fi
# archive_command stays a no-op while this server is a standby; failover.sh points it at the local repository on promotion.
exec docker-entrypoint.sh postgres \
  -c archive_mode=on -c archive_command=/bin/true -c archive_timeout=60s \
  -c shared_buffers="${STANDBY_SHARED_BUFFERS:-4GB}" \
  -c hot_standby=on -c hot_standby_feedback=on -c max_standby_streaming_delay=30s \
  -c wal_receiver_status_interval=5s \
  "${extra[@]}" "$@"
