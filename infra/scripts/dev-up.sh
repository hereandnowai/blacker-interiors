#!/usr/bin/env bash
# Local development helper: ensure Docker is running (macOS), then start the data stack and wait for Postgres.
# WITH_AUTH=1 also starts Keycloak (container) with the dev realm and waits for its discovery document.
set -euo pipefail
cd "$(dirname "$0")/../compose/node-a"
if ! docker info >/dev/null 2>&1; then
  [ "$(uname)" = Darwin ] && open -a Docker
  for _ in $(seq 1 90); do docker info >/dev/null 2>&1 && break; sleep 2; done
fi
docker info >/dev/null 2>&1 || { echo "Docker is not available"; exit 1; }
docker compose --env-file dev.env.example -f data.yml up -d >/dev/null
ready=0
for _ in $(seq 1 60); do
  if docker compose --env-file dev.env.example -f data.yml ps --format '{{.Service}}:{{.Health}}' | grep -q 'postgres:healthy'; then ready=1; break; fi
  sleep 2
done
[ "$ready" = 1 ] || { echo "Postgres did not become healthy"; exit 1; }
echo "data stack ready"
if [ "${WITH_AUTH:-0}" = 1 ]; then
  bash ../../scripts/ensure-keycloak-db.sh
  docker compose --env-file dev.env.example -f data.yml -f auth.yml up -d keycloak >/dev/null
  for _ in $(seq 1 120); do
    curl -fsS -o /dev/null "http://127.0.0.1:${KC_PORT:-58080}/realms/designos/.well-known/openid-configuration" 2>/dev/null && { echo "keycloak ready"; exit 0; }
    sleep 3
  done
  docker compose --env-file dev.env.example -f data.yml -f auth.yml logs --tail 60 keycloak
  echo "Keycloak did not become ready"; exit 1
fi
