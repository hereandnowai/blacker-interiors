#!/usr/bin/env bash
# Offline check of the rendered WireGuard configs: roles, addresses, ports, and that no real key can leak.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
a="$(bash "$here/wireguard-setup.sh" print a)"; b="$(bash "$here/wireguard-setup.sh" print b)"
fail=0; check() { if eval "$2"; then echo "ok: $1"; else echo "FAIL: $1"; fail=1; fi; }
check "node A has no ListenPort (it dials out)"      '! grep -q ListenPort <<<"$a"'
check "node A dials Node B and keeps the NAT mapping" 'grep -q "Endpoint = " <<<"$a" && grep -q "PersistentKeepalive = 25" <<<"$a"'
check "node B listens on 51820 and has no Endpoint"   'grep -q "ListenPort = 51820" <<<"$b" && ! grep -q "Endpoint" <<<"$b"'
check "each side routes only the peer address"        'grep -q "AllowedIPs = 10.88.0.2/32" <<<"$a" && grep -q "AllowedIPs = 10.88.0.1/32" <<<"$b"'
check "dummy keys only in print mode"                 'grep -q DUMMY_PRIVATE_KEY_NOT_REAL <<<"$a$b"'
check "no default route through the tunnel"           '! grep -q "0.0.0.0/0" <<<"$a$b"'
custom="$(WG_PORT=51999 bash "$here/wireguard-setup.sh" print b)"
check "port is configurable" 'grep -q "ListenPort = 51999" <<<"$custom"'
[ "$fail" -eq 0 ] && echo "WIREGUARD CONFIG CHECKS PASSED"
exit "$fail"
