#!/usr/bin/env bash
# Builds the api, worker, web, render and ai-worker images and proves each one starts and does its job against the dev data stack.
# Used by CI and runnable locally. KEEP=1 leaves the containers.
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root"
pass=0; failn=0
ok() { echo "ok:   $1"; pass=$((pass + 1)); }
bad() { echo "FAIL: $1"; failn=$((failn + 1)); }
cleanup() { [ "${KEEP:-0}" = 1 ] || docker rm -f designos-smoke-api designos-smoke-worker designos-smoke-web >/dev/null 2>&1; }
trap cleanup EXIT
bash "$root/infra/scripts/dev-up.sh" | tail -1
# the api resolves tenants through functions in the platform schema, so the database needs the real migrations
for f in "$root"/packages/db/migrations/*.sql; do
  docker exec -i -e PGPASSWORD=dev-owner-pw designos-data-postgres-1 psql -h 127.0.0.1 -U designos_owner -d designos -v ON_ERROR_STOP=1 -q <"$f" >/dev/null 2>&1 || { echo "migration $(basename "$f") failed"; break; }
done
for t in api worker web render ai-worker; do
  if DOCKER_BUILDKIT=1 docker build -q -f infra/docker/Dockerfile --target "$t" -t "designos-$t:smoke" . >/dev/null; then ok "image $t builds"; else bad "image $t builds"; fi
done
common=(--network designos-net -e PLATFORM_BASE_DOMAIN=example.test -e EXTRA_PLATFORM_HOSTS=localhost
  -e DATABASE_URL_APP=postgresql://designos_app:dev-app-pw@postgres:5432/designos
  -e DATABASE_URL_PLATFORM=postgresql://designos_platform:dev-platform-pw@postgres:5432/designos
  -e VALKEY_URL=redis://valkey:6379 -e S3_ENDPOINT=http://seaweedfs:8333 -e S3_BUCKET=x -e S3_ACCESS_KEY_ID=x -e S3_SECRET_ACCESS_KEY=x
  -e KEYCLOAK_ISSUER=http://localhost:58080/realms/designos)
docker rm -f designos-smoke-api designos-smoke-worker designos-smoke-web >/dev/null 2>&1

docker run -d --name designos-smoke-api "${common[@]}" -p 127.0.0.1:3777:3001 designos-api:smoke >/dev/null
for _ in $(seq 1 40); do curl -fsS -o /dev/null http://127.0.0.1:3777/readyz 2>/dev/null && break; sleep 1; done
# Checks below look inside captured text with [[ ]], never "cmd | grep -q": with pipefail, grep leaving at the first
# match makes a command that is still writing fail, and the check with it.
ready=$(curl -sS http://127.0.0.1:3777/readyz 2>/dev/null)
[[ "$ready" == *'"status":"ready"'* ]] && ok "api is ready (database and valkey reachable)" || bad "api is ready: $ready"
[ "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: nope.invalid' http://127.0.0.1:3777/me)" = 404 ] && ok "api rejects an unknown host with 404" || bad "api unknown host"
[ "$(docker exec designos-smoke-api id -un)" = node ] && ok "api runs as an unprivileged user" || bad "api user"
docker exec designos-smoke-api test -f /repo/config/ai-models.allowlist.json && ok "api image carries the model allow-list" || bad "allow-list present"
docker exec designos-smoke-api sh -c 'test ! -d /repo/reference && test ! -d /repo/docs' && ok "api image carries no client reference files or docs" || bad "image contents"

docker run -d --name designos-smoke-worker "${common[@]}" designos-worker:smoke >/dev/null
worker_log=""
for _ in $(seq 1 30); do
  worker_log=$(docker logs designos-smoke-worker 2>&1)
  [[ "$worker_log" == *"worker started"* ]] && break
  sleep 1
done
[[ "$worker_log" == *"worker started"* ]] && ok "worker starts and connects" || bad "worker starts: $(printf '%s\n' "$worker_log" | tail -3)"

# The worker image can print a PDF under the restrictions it runs with in production (read-only file system, no
# capabilities, only /tmp to write to): the browser, its system libraries and the document fonts are all there.
selftest=$(docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 1g designos-worker:smoke node --import tsx src/pdf-selftest.ts 2>&1)
[[ "$selftest" == *"pdf selftest ok: en"* && "$selftest" == *"pdf selftest ok: ar"* ]] \
  && ok "worker image prints a PDF, in English and Arabic, on a read-only file system" || bad "worker pdf selftest: $selftest"

# The worker image can cover personal text on a plan with nothing but what is in the image (ADR-0011): Tesseract,
# its language data and a font to draw the test picture with, on a read-only file system and without a network.
redacttest=$(docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 1g --network none designos-worker:smoke node --import tsx src/redact-selftest.ts 2>&1)
[[ "$redacttest" == *"redact selftest ok"* ]] \
  && ok "worker image covers personal text without a network" || bad "redact selftest: $redacttest"

# The AI worker's image can start under the restrictions it runs with in production (ADR-0012): the allow-list,
# every prompt and the pinned LangChain packages are in place. It calls no model and needs no key.
aitest=$(docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 512m --network none designos-ai-worker:smoke .venv/bin/python -m designos_ai_worker.selftest 2>&1)
[[ "$aitest" == *"ai worker selftest ok"* ]] \
  && ok "ai-worker image starts on a read-only file system without a network" || bad "ai worker selftest: $aitest"
aiuser=$(docker run --rm designos-ai-worker:smoke id -un 2>&1)
[ "$aiuser" = nobody ] && ok "ai-worker runs as an unprivileged user" || bad "ai-worker user: $aiuser"
# Without its token it refuses to start, and says which setting is missing, not its value.
ainotoken=$(docker run --rm --network none -e API_INTERNAL_URL=http://api:3001 -e PUBLIC_URL=https://x.example.test \
  -e VALKEY_URL=redis://valkey:6379 designos-ai-worker:smoke 2>&1)
[[ "$ainotoken" == *"missing settings: AI_WORKER_TOKEN"* ]] \
  && ok "ai-worker refuses to start without its token" || bad "ai-worker without token: $ainotoken"

# The render image can render under the restrictions it runs with in production (ADR-0013): Blender, the system
# libraries it needs and our script are all there, and it needs nothing but /tmp to write to.
rendertest=$(docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 4g designos-render:smoke node --import tsx src/render-selftest.ts 2>&1)
[[ "$rendertest" == *"render selftest ok"* ]] \
  && ok "render image renders a room with Blender on a read-only file system" || bad "render selftest: $rendertest"

docker run -d --name designos-smoke-web --network designos-net -p 127.0.0.1:3778:3000 \
  -e PUBLIC_URL=http://localhost:3778 -e API_INTERNAL_URL=http://designos-smoke-api:3001 -e VALKEY_URL=redis://valkey:6379 \
  -e KEYCLOAK_ISSUER=http://localhost:58080/realms/designos -e KEYCLOAK_CLIENT_SECRET=x -e SESSION_SECRET=ZGV2LW9ubHktc2Vzc2lvbi1zZWNyZXQtMzItYnl0ZXM= designos-web:smoke >/dev/null
for _ in $(seq 1 40); do curl -fsS -o /dev/null http://127.0.0.1:3778/ 2>/dev/null && break; sleep 1; done
body=$(curl -sS http://127.0.0.1:3778/ 2>/dev/null)
[[ "$body" == *"Run your interior design business"* ]] && ok "web serves the landing page" || bad "web landing page"
web_headers=$(curl -sSI http://127.0.0.1:3778/ 2>/dev/null | tr '[:upper:]' '[:lower:]')
[[ "$web_headers" == *"content-security-policy"* ]] && ok "web sets security headers" || bad "web security headers"
[ "$(docker exec designos-smoke-web id -un)" = node ] && ok "web runs as an unprivileged user" || bad "web user"

echo "---- $pass passed, $failn failed"
if [ "$failn" -gt 0 ]; then for c in api worker web; do echo "--- $c logs"; docker logs "designos-smoke-$c" 2>&1 | tail -15; done; exit 1; fi
