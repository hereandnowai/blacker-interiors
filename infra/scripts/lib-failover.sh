#!/usr/bin/env bash
# Shared helpers for failover.sh and failback.sh. Sourced, never run.
# Everything environment-specific comes from an env file (sops-decrypted at run time) or the environment, never from here.

REPO="${REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
STATE_DIR="${STATE_DIR:-/var/lib/designos}"; mkdir -p "$STATE_DIR" 2>/dev/null || STATE_DIR="$(mktemp -d)"
LOG="${LOG:-$STATE_DIR/$(basename "$0" .sh)-$(date -u +%Y%m%dT%H%M%SZ).log}"
CF_API_BASE="${CF_API_BASE:-https://api.cloudflare.com/client/v4}"
T0=$(date +%s); STEP_T=$T0; STEP_NAME=""; TIMINGS=()

log()  { printf '%s  %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$LOG" >&2; }
die()  { log "ABORT: $*"; exit 1; }
step() { # name: closes the previous step's timer, opens a new one
  local now; now=$(date +%s)
  [ -n "$STEP_NAME" ] && TIMINGS+=("$STEP_NAME: $((now-STEP_T))s")
  STEP_T=$now; STEP_NAME="$1"; log "== $1"
}
finish_timings() {
  local now; now=$(date +%s)
  [ -n "$STEP_NAME" ] && TIMINGS+=("$STEP_NAME: $((now-STEP_T))s"); STEP_NAME=""
  log "---- timings (total $((now-T0))s)"; for t in "${TIMINGS[@]}"; do log "  $t"; done
}
need() { local v; for v in "$@"; do [ -n "${!v:-}" ] || die "missing setting: $v"; done; }
load_env() { # file
  if [ -f "$1" ]; then set -a; . "$1"; set +a; fi
}

# ---- Cloudflare: only the tunnel (fencing and the connector token) -----------------------------------------
cf() { # method path [json-body]
  curl -fsS --max-time 20 -X "$1" -H "Authorization: Bearer $CF_API_TOKEN" -H "Content-Type: application/json" \
    ${3:+--data "$3"} "$CF_API_BASE/accounts/$CF_ACCOUNT_ID/cfd_tunnel/$CF_TUNNEL_ID$2"
}
tunnel_connections() { # prints the number of live connectors, or -1 if Cloudflare cannot be asked
  local out; out=$(cf GET "" 2>/dev/null) || { echo -1; return; }
  printf '%s' "$out" | python3 -c 'import sys,json; d=json.load(sys.stdin)["result"]; print(len(d.get("connections") or []))' 2>/dev/null || echo -1
}
rotate_tunnel_secret() { # replaces the secret so every existing connector token stops working; prints the new connector token
  local secret; secret=$(head -c 32 /dev/urandom | base64 | tr -d '\n')
  cf PATCH "" "{\"tunnel_secret\":\"$secret\"}" >/dev/null || return 1
  cf GET "/token" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"])'
}

# ---- probes -----------------------------------------------------------------------------------------------
tcp_open() { # host port [seconds]
  python3 - "$1" "$2" "${3:-5}" <<'PY'
import socket, sys
try:
    socket.create_connection((sys.argv[1], int(sys.argv[2])), timeout=float(sys.argv[3])).close()
except OSError:
    sys.exit(1)
PY
}
wait_until() { # description seconds command...
  local d="$1" secs="$2"; shift 2; local end=$((SECONDS+secs))
  while [ $SECONDS -lt $end ]; do if "$@" >/dev/null 2>&1; then log "ok: $d"; return 0; fi; sleep 3; done
  log "TIMEOUT: $d"; return 1
}
http_ok() { local code; code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$1") ; [[ "$code" =~ ^(2|3)[0-9][0-9]$ ]]; }
notify() { # title message; best effort, the primary channel may be exactly what is down
  [ -n "${NTFY_URL:-}" ] || return 0
  curl -fsS --max-time 8 -H "Title: $1" ${NTFY_TOKEN:+-H "Authorization: Bearer $NTFY_TOKEN"} -d "$2" "$NTFY_URL" >/dev/null 2>&1 || true
}
