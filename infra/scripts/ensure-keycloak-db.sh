#!/usr/bin/env bash
# Idempotent: creates the keycloak role and database on an existing cluster (initdb scripts only run on a fresh volume).
set -euo pipefail
PW="${KEYCLOAK_DB_PASSWORD:-dev-keycloak-pw}"; OWNER_PW="${POSTGRES_OWNER_PASSWORD:-dev-owner-pw}"
psql_() { docker exec -e PGPASSWORD="$OWNER_PW" "${PG_CONTAINER:-designos-data-postgres-1}" psql -h 127.0.0.1 -U designos_owner -d postgres -v ON_ERROR_STOP=1 -Atc "$1"; }
[ "$(psql_ "select 1 from pg_roles where rolname='keycloak'")" = 1 ] || psql_ "CREATE ROLE keycloak LOGIN PASSWORD '$PW' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"
[ "$(psql_ "select 1 from pg_database where datname='keycloak'")" = 1 ] || { psql_ "CREATE DATABASE keycloak OWNER keycloak"; psql_ "REVOKE ALL ON DATABASE keycloak FROM PUBLIC"; }
echo "keycloak database ready"
