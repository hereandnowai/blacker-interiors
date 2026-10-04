#!/usr/bin/env bash
# S13: deploy one image tag to production on Node A, with a health gate and an automatic rollback of the containers.
# Called by .github/workflows/deploy.yml on the Node A runner after a person confirmed; also usable by hand.
#
#   deploy-prod.sh <image-tag>
#
# Order: record the running tag, take an incremental backup, run migrations, start the new containers, wait until healthy and
# until the public URL answers. If either gate fails the previous tag is started again. Database migrations are NOT rolled back:
# they must be backward compatible with the previous release (expand first, contract in a later release; see docs/runbooks/deploy.md).
set -uo pipefail
tag="${1:?image tag}"
here="$(cd "$(dirname "$0")" && pwd)"; compose_dir="$here/../compose/node-a"
STATE_DIR="${STATE_DIR:-/var/lib/designos}"; mkdir -p "$STATE_DIR"
ENV_SOPS="${ENV_SOPS:-$compose_dir/.env.sops}"
umask 077; tmp_env=""; trap '[ -n "$tmp_env" ] && rm -f "$tmp_env"' EXIT
if [ -n "${DEPLOY_ENV_FILE:-}" ]; then env_file="$DEPLOY_ENV_FILE"
else command -v sops >/dev/null || { echo "sops is required" >&2; exit 2; }
  tmp_env="$(mktemp)"; sops --decrypt --input-type dotenv --output-type dotenv "$ENV_SOPS" >"$tmp_env" || { echo "cannot decrypt $ENV_SOPS" >&2; exit 2; }; env_file="$tmp_env"; fi
dc() { IMAGE_TAG="$1" docker compose --env-file "$env_file" -p "${APP_PROJECT:-designos-app}" -f "$compose_dir/app.yml" "${@:2}"; }
prev="$(cat "$STATE_DIR/last-good-tag" 2>/dev/null || true)"
echo "deploying $tag (previous good: ${prev:-none})"

gate() { # tag: containers healthy and the public URL answers
  local end=$((SECONDS+${GATE_SECONDS:-300})) pu
  pu="$(grep -E '^PLATFORM_URL=' "$env_file" | cut -d= -f2-)"
  while [ $SECONDS -lt $end ]; do
    if [ "$(dc "$1" ps --format '{{.Service}} {{.Health}}' api | awk '{print $2}')" = healthy ] \
       && [ "$(dc "$1" ps --format '{{.State}}' web worker | sort -u | tr '\n' ' ')" = "running " ] \
       && { [ -z "$pu" ] || [ -n "${SKIP_PUBLIC_CHECK:-}" ] || curl -fsS --max-time 10 -o /dev/null "$pu"; }; then return 0; fi
    sleep 5
  done
  return 1
}

# A fresh restore point right before changing anything (best effort: a missing backup setup must not block a security fix).
if [ -x "$here/backup-run.sh" ] && [ -z "${SKIP_BACKUP:-}" ]; then "$here/backup-run.sh" incr || echo "WARNING: pre-deploy incremental backup failed; continuing"; fi

echo "== migrate"
dc "$tag" --profile tools run --rm migrate || { echo "migration failed: nothing was changed in the running application" >&2; exit 1; }
echo "== start $tag"
dc "$tag" up -d api worker web || { echo "could not start the new containers" >&2; [ -n "$prev" ] && dc "$prev" up -d api worker web; exit 1; }
if gate "$tag"; then
  echo "$tag" >"$STATE_DIR/last-good-tag"; echo "$(date -u +%FT%TZ) $tag" >>"$STATE_DIR/deploy-history"
  echo "DEPLOYED $tag"; exit 0
fi
echo "HEALTH GATE FAILED for $tag" >&2; dc "$tag" logs --tail 40 api web worker >&2 2>/dev/null
if [ -n "$prev" ]; then
  echo "rolling back containers to $prev (database migrations stay applied)" >&2
  dc "$prev" up -d api worker web && gate "$prev" && echo "ROLLED BACK to $prev" >&2 || echo "ROLLBACK ALSO UNHEALTHY: manual action needed" >&2
else echo "no previous good tag recorded: nothing to roll back to" >&2; fi
exit 1
