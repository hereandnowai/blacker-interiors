#!/bin/bash
# ADR-0007: the physical replication role and slot Node B's standby uses. Reachable only from the WireGuard subnet.
# Runs on first start of a fresh data directory. The slot makes the primary keep WAL the standby has not yet received;
# max_slot_wal_keep_size (data.yml) caps how much disk a long outage can consume.
set -euo pipefail
: "${REPLICATION_PASSWORD:?REPLICATION_PASSWORD is required}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE replicator LOGIN REPLICATION PASSWORD '${REPLICATION_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
SELECT pg_create_physical_replication_slot('node_b');
SQL
echo "host replication replicator ${REPLICATION_ALLOWED_CIDR:-10.88.0.0/24} scram-sha-256" >>"$PGDATA/pg_hba.conf"
