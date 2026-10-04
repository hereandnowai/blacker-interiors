#!/usr/bin/env bash
# S9: start and stop the staging project on Node A. Staging is off by default (owner change 3) so it costs nothing
# while idle. deploy.yml calls `up` before the browser tests and `down` afterwards.
#
#   staging.sh up [IMAGE_TAG]   start staging with the given image tag (default: tag in the env file, else HEAD)
#   staging.sh down             stop containers, keep data
#   staging.sh reset            stop and delete staging data volumes (never touches production)
#   staging.sh url              print the staging URL derived from the configuration
#   staging.sh status
#
# Configuration comes from an env file, never from this script: STAGING_ENV_FILE (plaintext, dev) or
# infra/compose/node-a/staging.env.sops (sops+age). Hostnames are derived from PLATFORM_BASE_DOMAIN and
# STAGING_HOST_LABEL, so nothing here is hardcoded.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
compose_dir="$here/../compose/node-a"
cmd="${1:-status}"
shift || true

tmp_env=""
cleanup() { [ -n "$tmp_env" ] && rm -f "$tmp_env"; return 0; }
trap cleanup EXIT

load_env() {
  if [ -n "${STAGING_ENV_FILE:-}" ]; then
    env_file="$STAGING_ENV_FILE"
  elif [ -f "$compose_dir/staging.env.sops" ]; then
    command -v sops >/dev/null || { echo "sops is required to read staging.env.sops" >&2; exit 2; }
    umask 077
    tmp_env="$(mktemp)"
    sops --decrypt --input-type dotenv --output-type dotenv "$compose_dir/staging.env.sops" >"$tmp_env"
    env_file="$tmp_env"
  else
    echo "No configuration: set STAGING_ENV_FILE or create $compose_dir/staging.env.sops (see staging.env.example)" >&2
    exit 2
  fi
  set -a
  # shellcheck disable=SC1090
  . "$env_file"
  set +a
  : "${PLATFORM_BASE_DOMAIN:?PLATFORM_BASE_DOMAIN missing from the env file}"
  label="${STAGING_HOST_LABEL:-designos-staging}"
  export STAGING_HOST="$label.$PLATFORM_BASE_DOMAIN"
  export STAGING_URL="${STAGING_URL:-https://$STAGING_HOST}"
}

dc() { docker compose -p designos-staging -f "$compose_dir/staging.yml" "$@"; }

case "$cmd" in
  up)
    load_env
    export IMAGE_TAG="${1:-${IMAGE_TAG:-$(git -C "$here" rev-parse --short=12 HEAD)}}"
    echo "starting staging at $STAGING_URL with images tagged $IMAGE_TAG"
    dc up -d staging-postgres staging-valkey staging-seaweedfs
    dc run --rm staging-migrate
    dc up -d --wait staging-keycloak staging-api staging-worker staging-web
    echo "staging is up: $STAGING_URL"
    ;;
  down)
    # No env needed to stop, but compose still interpolates the file, so supply placeholders for required vars.
    if load_env 2>/dev/null; then :; else export PLATFORM_BASE_DOMAIN=unused; fi
    export IMAGE_TAG="${IMAGE_TAG:-unused}"
    dc down --remove-orphans
    echo "staging is down (data kept; use reset to delete it)"
    ;;
  reset)
    load_env
    export IMAGE_TAG="${IMAGE_TAG:-unused}"
    dc down --remove-orphans --volumes
    echo "staging data deleted"
    ;;
  url)
    load_env
    echo "$STAGING_URL"
    ;;
  status)
    docker ps --filter "label=com.docker.compose.project=designos-staging" --format 'table {{.Names}}\t{{.Status}}' || true
    ;;
  *)
    echo "usage: staging.sh up [IMAGE_TAG] | down | reset | url | status" >&2
    exit 64
    ;;
esac
