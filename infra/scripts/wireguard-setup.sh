#!/usr/bin/env bash
# S10: the private link between Node A and Node B (ADR-0007). Node B listens on one UDP port; Node A dials in.
# Replication, backups, registry pulls and metrics all use these addresses, never public ones.
#
#   wireguard-setup.sh keygen <a|b>        create /etc/wireguard/wg0.key if missing, print ONLY the public key
#   wireguard-setup.sh configure <a|b>     write /etc/wireguard/wg0.conf and enable wg-quick@wg0
#   wireguard-setup.sh print <a|b>         render the config to stdout with dummy keys (no root, used by CI)
#
# Environment for `configure`:  PEER_PUBLIC_KEY (the other node's public key)
#                               PEER_ENDPOINT   (Node A only: Node B's public address as host:port)
# Optional: WG_ADDR_A (10.88.0.1) WG_ADDR_B (10.88.0.2) WG_PORT (51820) WG_IFACE (wg0)
# The private key never leaves /etc/wireguard (mode 600), is never printed, and is never committed.
set -euo pipefail
mode="${1:-}"; role="${2:-}"
WG_ADDR_A="${WG_ADDR_A:-10.88.0.1}"; WG_ADDR_B="${WG_ADDR_B:-10.88.0.2}"; WG_PORT="${WG_PORT:-51820}"; WG_IFACE="${WG_IFACE:-wg0}"
DIR="${WG_DIR:-/etc/wireguard}"

usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 64; }
[ -n "$mode" ] && [ "$role" = a -o "$role" = b ] || usage

render() { # private-key, peer-public-key, peer-endpoint
  local self peer
  if [ "$role" = a ]; then self="$WG_ADDR_A"; peer="$WG_ADDR_B"; else self="$WG_ADDR_B"; peer="$WG_ADDR_A"; fi
  echo "# Managed by infra/scripts/wireguard-setup.sh. Node $(echo "$role" | tr a-z A-Z)."
  echo "[Interface]"
  echo "Address = ${self}/24"
  echo "PrivateKey = $1"
  [ "$role" = b ] && echo "ListenPort = ${WG_PORT}"
  echo
  echo "[Peer]"
  echo "PublicKey = $2"
  echo "AllowedIPs = ${peer}/32"
  if [ "$role" = a ]; then
    echo "Endpoint = $3"
    echo "PersistentKeepalive = 25" # Node A is behind home NAT; keep the mapping open
  fi
}

case "$mode" in
  print)
    render "DUMMY_PRIVATE_KEY_NOT_REAL=" "DUMMY_PEER_PUBLIC_KEY_NOT_REAL=" "node-b.example.invalid:${WG_PORT}"
    ;;
  keygen)
    [ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
    command -v wg >/dev/null || { apt-get update -y >/dev/null && apt-get install -y wireguard >/dev/null; }
    install -d -m 700 "$DIR"
    if [ ! -s "$DIR/$WG_IFACE.key" ]; then ( umask 077; wg genkey >"$DIR/$WG_IFACE.key" ); fi
    wg pubkey <"$DIR/$WG_IFACE.key"
    ;;
  configure)
    [ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
    : "${PEER_PUBLIC_KEY:?set PEER_PUBLIC_KEY to the other node's public key}"
    [ "$role" = b ] || : "${PEER_ENDPOINT:?set PEER_ENDPOINT to Node B's public host:port}"
    [ -s "$DIR/$WG_IFACE.key" ] || { echo "run keygen first" >&2; exit 1; }
    ( umask 077; render "$(cat "$DIR/$WG_IFACE.key")" "$PEER_PUBLIC_KEY" "${PEER_ENDPOINT:-}" >"$DIR/$WG_IFACE.conf" )
    systemctl enable --now "wg-quick@$WG_IFACE"
    systemctl restart "wg-quick@$WG_IFACE"
    peer=$([ "$role" = a ] && echo "$WG_ADDR_B" || echo "$WG_ADDR_A")
    echo "waiting for a handshake with $peer"
    for _ in $(seq 1 20); do
      if wg show "$WG_IFACE" latest-handshakes | awk '{exit !($2 > 0)}'; then ping -c 2 -W 2 "$peer" >/dev/null && { echo "link is up: $peer reachable"; exit 0; }; fi
      sleep 3
    done
    echo "no handshake yet: check the Oracle security list (UDP ${WG_PORT}), ufw, and that Node A has the right endpoint" >&2
    exit 1
    ;;
  *) usage ;;
esac
