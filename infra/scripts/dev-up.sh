#!/usr/bin/env bash
# Local development helper: ensure Docker is running (macOS), then start the data stack and wait for Postgres.
set -euo pipefail
cd "$(dirname "$0")/../compose/node-a"
if ! docker info >/dev/null 2>&1; then
  [ "$(uname)" = Darwin ] && open -a Docker
  for _ in $(seq 1 90); do docker info >/dev/null 2>&1 && break; sleep 2; done
fi
docker info >/dev/null 2>&1 || { echo "Docker is not available"; exit 1; }
docker compose --env-file dev.env.example -f data.yml up -d >/dev/null
for _ in $(seq 1 60); do
  docker compose --env-file dev.env.example -f data.yml ps --format '{{.Service}}:{{.Health}}' | grep -q 'postgres:healthy' && { echo "data stack ready"; exit 0; }
  sleep 2
done
echo "Postgres did not become healthy"; exit 1
