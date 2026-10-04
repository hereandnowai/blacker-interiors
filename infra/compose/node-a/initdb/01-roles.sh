#!/bin/bash
# Creates the three runtime roles (ADR-0001): owner runs migrations only; app has no BYPASSRLS; platform bypasses RLS for audited cross-tenant jobs.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE designos_app LOGIN PASSWORD '${DESIGNOS_APP_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE designos_platform LOGIN PASSWORD '${DESIGNOS_PLATFORM_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
REVOKE ALL ON DATABASE ${POSTGRES_DB} FROM PUBLIC;
GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO designos_app, designos_platform;
SQL
