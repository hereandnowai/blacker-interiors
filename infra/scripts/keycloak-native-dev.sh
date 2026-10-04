#!/usr/bin/env bash
# Fallback for local development when the Keycloak container image cannot be pulled: run the release distribution
# natively against the compose Postgres. Usage: KC_HOME=/path/to/keycloak-26.8.0 infra/scripts/keycloak-native-dev.sh
# Version must match docs/dependencies.md. Never used in production (Node A runs the pinned container).
set -euo pipefail
: "${KC_HOME:?set KC_HOME to an unpacked keycloak distribution}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
bash "$root/infra/scripts/ensure-keycloak-db.sh"
mkdir -p "$KC_HOME/data/import" "$KC_HOME/themes" && cp "$root/infra/keycloak/realm-designos.dev.json" "$KC_HOME/data/import/realm.json"
rm -rf "$KC_HOME/themes/designos" && cp -R "$root/infra/keycloak/themes/designos" "$KC_HOME/themes/designos"
export KC_DB=postgres KC_DB_URL="jdbc:postgresql://127.0.0.1:${POSTGRES_PORT:-55432}/keycloak"
export KC_DB_USERNAME=keycloak KC_DB_PASSWORD="${KEYCLOAK_DB_PASSWORD:-dev-keycloak-pw}"
export KC_BOOTSTRAP_ADMIN_USERNAME=kcadmin KC_BOOTSTRAP_ADMIN_PASSWORD="${KC_BOOTSTRAP_ADMIN_PASSWORD:-dev-kcadmin-pw}"
export KC_HTTP_ENABLED=true KC_HTTP_PORT="${KC_PORT:-58080}" KC_HOSTNAME="http://localhost:${KC_PORT:-58080}" KC_HOSTNAME_STRICT=false
export KC_HEALTH_ENABLED=true PLATFORM_URL="${PLATFORM_URL:-http://localhost:3000}" DESIGNOS_WEB_CLIENT_SECRET="${DESIGNOS_WEB_CLIENT_SECRET:-dev-web-client-secret}"
exec "$KC_HOME/bin/kc.sh" start-dev --import-realm
