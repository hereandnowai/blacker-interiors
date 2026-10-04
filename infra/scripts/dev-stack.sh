#!/usr/bin/env bash
# One command for local development: Docker + data stack + Keycloak, healthy and ready.
# Keycloak runs as a container when KC_HOME is unset, natively from an unpacked distribution when KC_HOME is set
# (see keycloak-native-dev.sh). A Postgres restart leaves Keycloak with dead connections (HTTP 500 on first use),
# so Keycloak is restarted whenever an admin login fails.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
bash "$root/infra/scripts/dev-up.sh" | tail -1
KC="http://127.0.0.1:${KC_PORT:-58080}"
kc_healthy() {
  curl -fsS -o /dev/null -X POST "$KC/realms/master/protocol/openid-connect/token" \
    -d grant_type=password -d client_id=admin-cli -d username=kcadmin -d "password=${KC_BOOTSTRAP_ADMIN_PASSWORD:-dev-kcadmin-pw}" 2>/dev/null
}
if ! kc_healthy; then
  if [ -n "${KC_HOME:-}" ]; then
    pkill -f "$KC_HOME" 2>/dev/null || true; sleep 2
    (nohup bash "$root/infra/scripts/keycloak-native-dev.sh" >"${LOG_DIR:-$root/.dev-logs}/keycloak.log" 2>&1 &)
  else
    WITH_AUTH=1 bash "$root/infra/scripts/dev-up.sh" | tail -1
  fi
  for _ in $(seq 1 120); do kc_healthy && break; sleep 2; done
fi
kc_healthy && echo "keycloak healthy" || { echo "Keycloak not healthy"; exit 1; }
