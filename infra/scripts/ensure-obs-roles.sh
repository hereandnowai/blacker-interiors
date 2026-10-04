#!/usr/bin/env bash
# Idempotent: creates the GlitchTip database and the read-only monitoring role used by postgres-exporter.
# Run after migrations (it grants on platform.backup_runs). Safe to run repeatedly.
set -euo pipefail
OWNER_PW="${POSTGRES_OWNER_PASSWORD:-dev-owner-pw}"; C="${PG_CONTAINER:-designos-data-postgres-1}"
GT_PW="${GLITCHTIP_DB_PASSWORD:-dev-glitchtip-pw}"; MON_PW="${POSTGRES_MONITOR_PASSWORD:-dev-monitor-pw}"
psql_() { docker exec -e PGPASSWORD="$OWNER_PW" "$C" psql -h 127.0.0.1 -U designos_owner -d "${2:-postgres}" -v ON_ERROR_STOP=1 -Atc "$1"; }
[ "$(psql_ "select 1 from pg_roles where rolname='glitchtip'")" = 1 ] || psql_ "CREATE ROLE glitchtip LOGIN PASSWORD '$GT_PW' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"
[ "$(psql_ "select 1 from pg_database where datname='glitchtip'")" = 1 ] || { psql_ "CREATE DATABASE glitchtip OWNER glitchtip"; psql_ "REVOKE ALL ON DATABASE glitchtip FROM PUBLIC"; }
[ "$(psql_ "select 1 from pg_roles where rolname='designos_monitor'")" = 1 ] || psql_ "CREATE ROLE designos_monitor LOGIN PASSWORD '$MON_PW' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"
psql_ "GRANT pg_monitor TO designos_monitor" >/dev/null
psql_ "GRANT CONNECT ON DATABASE designos TO designos_monitor" >/dev/null
psql_ "GRANT USAGE ON SCHEMA platform TO designos_monitor" designos >/dev/null
psql_ "GRANT SELECT ON platform.backup_runs TO designos_monitor" designos >/dev/null
echo "observability database roles ready"
