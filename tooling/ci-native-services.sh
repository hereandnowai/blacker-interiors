#!/usr/bin/env bash
# The services the integration suites need, started without Docker: for the self-hosted runner on Node A, which
# has no Docker access of its own (docs/runbooks/ci-runner.md). PostgreSQL comes from the machine's own packages;
# Valkey and SeaweedFS from downloads pinned by version and checksum (the versions of the compose files). Everything
# runs as the runner's user, listens on 127.0.0.1 only, on ports clear of the live stack, and is stopped and thrown
# away at the end of the job.
#
# Usage: tooling/ci-native-services.sh start   (prints the settings for the tests on standard output, as KEY=value)
#        tooling/ci-native-services.sh stop
set -euo pipefail
cmd="${1:-}"

VALKEY_VERSION=9.1.2
VALKEY_SHA256=0d2a79936cbafa5f527a5175536bb17bd3f767f95f53529e59dddfacf762eec0 # gitleaks:allow (a published download checksum, not a secret)
SEAWEEDFS_VERSION=4.48
SEAWEEDFS_SHA256=4a7d108384d044d95212d1342cdda9533fa55842c1c9b41f606ca3c8a9561124

STATE="${CI_SERVICES_DIR:-${RUNNER_TEMP:-/tmp}/designos-ci-services}"
CACHE="${CI_TOOLS_CACHE:-$HOME/.cache/designos-ci}"
POSTGRES_PORT="${POSTGRES_PORT:-57432}"
VALKEY_PORT="${VALKEY_PORT:-57379}"
S3_PORT="${S3_PORT:-47333}"
# SeaweedFS's own parts, each with an HTTP and a gRPC port (the default gRPC port, HTTP + 10000, would clash).
WEED_MASTER=47933
WEED_VOLUME=47980
WEED_FILER=47988
OWNER_PW="${POSTGRES_OWNER_PASSWORD:-dev-owner-pw}"
APP_PW="${POSTGRES_APP_PASSWORD:-dev-app-pw}"
PLATFORM_PW="${POSTGRES_PLATFORM_PASSWORD:-dev-platform-pw}"

log() { echo "ci-native-services: $*" >&2; }

pg_bin() {
  if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN"; return; fi
  local newest
  newest=$(find /usr/lib/postgresql -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort -V | tail -1)
  [ -n "$newest" ] && [ -x "$newest/bin/initdb" ] || { log "no PostgreSQL server binaries found (set PG_BIN)"; exit 1; }
  echo "$newest/bin"
}

# Downloads a file once into the cache and refuses it unless its checksum is the pinned one.
fetch() {
  local url=$1 sha=$2 out=$3
  if [ ! -f "$out" ] || ! echo "$sha  $out" | sha256sum -c --quiet - 2>/dev/null; then
    log "downloading $url"
    curl -fsSL --retry 3 -o "$out.part" "$url"
    echo "$sha  $out.part" | sha256sum -c --quiet - || { log "checksum mismatch for $url"; rm -f "$out.part"; exit 1; }
    mv "$out.part" "$out"
  fi
}

# True when nothing listens on 127.0.0.1:<port>.
port_free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

wait_for() {
  local what=$1; shift
  for _ in $(seq 1 60); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done
  log "$what did not start; its log follows"; tail -40 "$STATE/$what.log" >&2 || true; exit 1
}

start() {
  # A service left over from an earlier job would answer in place of the new one: refuse instead.
  for port in "$POSTGRES_PORT" "$VALKEY_PORT" "$S3_PORT" "$WEED_MASTER" "$WEED_VOLUME" "$WEED_FILER"; do
    port_free "$port" || { log "port $port is in use: run '$0 stop' first"; exit 1; }
  done
  mkdir -p "$STATE" "$CACHE"
  local bin
  bin=$(pg_bin)

  # PostgreSQL: a cluster of its own, the three roles of the compose files (ADR-0001), the database `designos`.
  if [ ! -d "$STATE/pg" ]; then
    printf '%s\n' "$OWNER_PW" >"$STATE/pw"
    "$bin/initdb" -D "$STATE/pg" -U designos_owner --pwfile="$STATE/pw" --auth=scram-sha-256 -E UTF8 --locale=C >"$STATE/postgres-init.log"
    rm -f "$STATE/pw"
  fi
  "$bin/pg_ctl" -D "$STATE/pg" -l "$STATE/postgres.log" -w \
    -o "-p $POSTGRES_PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories='$STATE' -c fsync=off -c synchronous_commit=off -c full_page_writes=off" start >/dev/null
  export PGPASSWORD="$OWNER_PW"
  local psql=("$bin/psql" -h 127.0.0.1 -p "$POSTGRES_PORT" -U designos_owner -v ON_ERROR_STOP=1 -q)
  if [ "$("${psql[@]}" -d postgres -Atc "SELECT count(*) FROM pg_roles WHERE rolname = 'designos_app'")" = 0 ]; then
    "${psql[@]}" -d postgres <<SQL
CREATE ROLE designos_app LOGIN PASSWORD '$APP_PW' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE designos_platform LOGIN PASSWORD '$PLATFORM_PW' NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
CREATE DATABASE designos;
REVOKE ALL ON DATABASE designos FROM PUBLIC;
GRANT CONNECT ON DATABASE designos TO designos_app, designos_platform;
SQL
  fi

  # Valkey, from the project's own build for Ubuntu 24.04.
  local valkey="$CACHE/valkey-$VALKEY_VERSION"
  if [ ! -x "$valkey/bin/valkey-server" ]; then
    fetch "https://download.valkey.io/releases/valkey-$VALKEY_VERSION-noble-x86_64.tar.gz" "$VALKEY_SHA256" "$CACHE/valkey.tgz"
    mkdir -p "$valkey" && tar -xzf "$CACHE/valkey.tgz" -C "$valkey" --strip-components=1
  fi
  "$valkey/bin/valkey-server" --port "$VALKEY_PORT" --bind 127.0.0.1 --save "" --appendonly no \
    --daemonize yes --pidfile "$STATE/valkey.pid" --logfile "$STATE/valkey.log" --dir "$STATE"
  wait_for valkey "$valkey/bin/valkey-cli" -p "$VALKEY_PORT" ping

  # SeaweedFS with its S3 gateway, one administrator key as in data.yml.
  local weed="$CACHE/weed-$SEAWEEDFS_VERSION"
  if [ ! -x "$weed" ]; then
    fetch "https://github.com/seaweedfs/seaweedfs/releases/download/$SEAWEEDFS_VERSION/linux_amd64.tar.gz" "$SEAWEEDFS_SHA256" "$CACHE/weed.tgz"
    tar -xzf "$CACHE/weed.tgz" -C "$CACHE" weed && mv "$CACHE/weed" "$weed"
  fi
  # Its sockets, logs and scratch files stay in the job's own folder: left in the shared /tmp by another user,
  # they stop the next start (a file in /tmp can only be replaced by its owner).
  mkdir -p "$STATE/weed" "$STATE/tmp" "$STATE/weed-logs"
  TMPDIR="$STATE/tmp" AWS_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID:-dev}" AWS_SECRET_ACCESS_KEY="${S3_SECRET_ACCESS_KEY:-dev}" \
    nohup "$weed" -logdir="$STATE/weed-logs" server -dir="$STATE/weed" -ip=127.0.0.1 -ip.bind=127.0.0.1 \
    -filer.localSocket="$STATE/filer.sock" -s3.localSocket="$STATE/s3.sock" \
    -master.port="$WEED_MASTER" -master.port.grpc=$((WEED_MASTER + 1)) -master.volumeSizeLimitMB=64 \
    -volume.port="$WEED_VOLUME" -volume.port.grpc=$((WEED_VOLUME + 1)) -volume.max=200 \
    -filer -filer.port="$WEED_FILER" -filer.port.grpc=$((WEED_FILER + 1)) \
    -s3 -s3.port="$S3_PORT" -s3.port.grpc=$((S3_PORT + 1)) >"$STATE/seaweedfs.log" 2>&1 &
  echo $! >"$STATE/seaweedfs.pid"
  wait_for seaweedfs curl -fsS -o /dev/null "http://127.0.0.1:$S3_PORT/status"

  log "PostgreSQL on $POSTGRES_PORT, Valkey on $VALKEY_PORT, SeaweedFS S3 on $S3_PORT"
  # What the tests read (apps/*/test-int/env.ts and harness.ts). KEYCLOAK_URL points at nothing on purpose: Node A
  # runs the live Keycloak on the port the Keycloak tests look at by default, and they must never reach it.
  cat <<ENV
PGHOST=127.0.0.1
POSTGRES_PORT=$POSTGRES_PORT
VALKEY_PORT=$VALKEY_PORT
S3_PORT=$S3_PORT
KEYCLOAK_URL=http://127.0.0.1:1
DATABASE_URL_OWNER=postgresql://designos_owner:$OWNER_PW@127.0.0.1:$POSTGRES_PORT/designos
ENV
}

stop() {
  local bin
  bin=$(pg_bin)
  [ -d "$STATE/pg" ] && "$bin/pg_ctl" -D "$STATE/pg" -m immediate stop >/dev/null 2>&1 || true
  local cli="$CACHE/valkey-$VALKEY_VERSION/bin/valkey-cli"
  [ -x "$cli" ] && "$cli" -p "$VALKEY_PORT" shutdown nosave >/dev/null 2>&1 || true
  for name in valkey seaweedfs; do
    [ -f "$STATE/$name.pid" ] && kill "$(cat "$STATE/$name.pid")" 2>/dev/null || true
  done
  # Only this job's own processes, by what they were started with.
  pkill -u "$(id -u)" -f "valkey-server 127.0.0.1:$VALKEY_PORT" 2>/dev/null || true
  pkill -u "$(id -u)" -f "weed server -dir=$STATE/weed" 2>/dev/null || true
  # Gone means the ports are free again.
  for _ in $(seq 1 30); do
    if port_free "$POSTGRES_PORT" && port_free "$VALKEY_PORT" && port_free "$S3_PORT" && port_free "$WEED_MASTER" \
      && port_free "$WEED_VOLUME" && port_free "$WEED_FILER"; then break; fi
    sleep 1
  done
  rm -rf "$STATE"
  log "stopped and removed"
}

case "$cmd" in
  start) start ;;
  stop) stop ;;
  *) echo "usage: $0 start|stop" >&2; exit 2 ;;
esac
