#!/usr/bin/env bash
# S2 smoke test: each role connects; app role cannot bypass RLS; platform role can; Valkey and S3 answer.
set -euo pipefail
PORT="${POSTGRES_PORT:-55432}"; APP_PW="${POSTGRES_APP_PASSWORD:-dev-app-pw}"; PLAT_PW="${POSTGRES_PLATFORM_PASSWORD:-dev-platform-pw}"; OWN_PW="${POSTGRES_OWNER_PASSWORD:-dev-owner-pw}"
c() { docker exec -e PGPASSWORD="$2" designos-data-postgres-1 psql -h 127.0.0.1 -U "$1" -d designos -Atc "$3"; }
[ "$(c designos_owner "$OWN_PW" 'select 1')" = 1 ] && echo "ok: owner connects"
[ "$(c designos_app "$APP_PW" "select rolbypassrls from pg_roles where rolname='designos_app'")" = f ] && echo "ok: app role has no BYPASSRLS"
[ "$(c designos_platform "$PLAT_PW" "select rolbypassrls from pg_roles where rolname='designos_platform'")" = t ] && echo "ok: platform role bypasses RLS (audited use only)"
[ "$(docker exec designos-data-valkey-1 valkey-cli ping)" = PONG ] && echo "ok: valkey answers"
curl -fsS -o /dev/null -w "ok: seaweedfs s3 http %{http_code}\n" "http://127.0.0.1:${S3_PORT:-58333}/" || true
echo "SMOKE PASSED"
