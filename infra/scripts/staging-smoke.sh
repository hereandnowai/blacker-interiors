#!/usr/bin/env bash
# S13: black-box checks of a running staging (or any) deployment through its public URL. No credentials needed.
#   staging-smoke.sh https://<staging host>
set -uo pipefail
base="${1:?base url}"; base="${base%/}"
pass=0; failn=0
ok() { echo "ok:   $1"; pass=$((pass+1)); }; bad() { echo "FAIL: $1"; failn=$((failn+1)); }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$@"; }
hdr()  { curl -sI --max-time 15 "$1" | tr -d '\r'; }
retry() { local n=$1; shift; local i; for i in $(seq 1 "$n"); do if "$@"; then return 0; fi; sleep 5; done; return 1; }
up() { [[ "$(code "$base/")" =~ ^(200|30[1278])$ ]]; }
retry 24 up && ok "landing page answers" || { bad "landing page answers"; echo "---- $pass passed, $failn failed"; exit 1; }
h="$(hdr "$base/")"
echo "$h" | grep -qi '^content-security-policy:' && ok "content security policy header is set" || bad "content security policy header is set"
echo "$h" | grep -qi '^x-frame-options:\|frame-ancestors' && ok "framing is restricted" || bad "framing is restricted"
echo "$h" | grep -qi '^strict-transport-security:' && ok "HSTS is set" || bad "HSTS is set"
[ "$(code "$base/auth/login")" = 307 ] || [ "$(code "$base/auth/login")" = 302 ] && ok "sign-in redirects to the identity provider" || bad "sign-in redirects to the identity provider"
loc="$(curl -sI --max-time 15 "$base/auth/login" | tr -d '\r' | sed -n 's/^[Ll]ocation: //p')"
[[ "$loc" == *"/realms/designos/protocol/openid-connect/auth"* ]] && ok "the identity provider's realm answers the redirect" || bad "the identity provider's realm answers the redirect ($loc)"
[ -n "$loc" ] && [[ "$(code "$loc")" =~ ^(200|302)$ ]] && ok "the identity provider's login page loads" || bad "the identity provider's login page loads"
[ "$(code "$base/api/does-not-exist")" != 200 ] && ok "unknown paths are not served as success" || bad "unknown paths are not served as success"
[ "$(code "$base/t/no-such-tenant/")" != 200 ] && ok "an unknown tenant is not served" || bad "an unknown tenant is not served"
[ "$(code "$base/admin")" != 200 ] && ok "the admin area is not open to anonymous users" || bad "the admin area is not open to anonymous users"
echo "---- $pass passed, $failn failed"; [ $failn -eq 0 ]
