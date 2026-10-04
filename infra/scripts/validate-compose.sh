#!/usr/bin/env bash
# S9: every production and staging compose file must parse with the documented example values and pass the
# ADR-0007 policy (no privileged, host network/PID, extra capabilities or writable bind mounts outside the workspace).
set -euo pipefail
cd "$(dirname "$0")/../compose/node-a"
fail=0
(
  cd ../node-b
  set -a; . ./node-b.env.example; set +a
  docker compose -f standby.yml config -q && echo "ok: node-b/standby.yml parses"
  docker compose -f failover.yml config -q && echo "ok: node-b/failover.yml parses"
  docker compose -f backup.yml config -q && echo "ok: node-b/backup.yml parses"
) || fail=1
check() { # file env-example
  (
    set -a
    # shellcheck disable=SC1090
    . "./$2"
    set +a
    export IMAGE_TAG="${IMAGE_TAG:-ci}" STAGING_HOST="${STAGING_HOST:-h.example.test}" STAGING_URL="${STAGING_URL:-https://h.example.test}"
    docker compose -f "$1" config -q
  ) && echo "ok: $1 parses" || { echo "FAILED: $1"; fail=1; }
}
check edge.yml prod.env.example
check app.yml prod.env.example
check runner-proxy.yml prod.env.example
check staging.yml staging.env.example
../../scripts/compose-policy.sh edge.yml app.yml staging.yml runner-proxy.yml ../node-b/standby.yml ../node-b/failover.yml ../node-b/backup.yml || fail=1
# Staging must never share a service name with production, or the shared network would alias them together.
python3 - <<'PY' || fail=1
import json, subprocess, sys
def names(f, env):
    out = subprocess.run(["docker","compose","-f",f,"config","--format","json"], capture_output=True, text=True, env=env)
    return set(json.loads(out.stdout)["services"])
import os
base = dict(os.environ)
def load(path):
    e = dict(base)
    for line in open(path):
        line=line.strip()
        if line and not line.startswith("#") and "=" in line:
            k,v=line.split("=",1); e[k]=v
    e.update(IMAGE_TAG="ci", STAGING_HOST="h.example.test", STAGING_URL="https://h.example.test")
    return e
prod = names("app.yml", load("prod.env.example")) | names("edge.yml", load("prod.env.example"))
stg = names("staging.yml", load("staging.env.example"))
clash = prod & stg
if clash:
    print("FAILED: service names shared by production and staging:", ", ".join(sorted(clash))); sys.exit(1)
print("ok: staging and production service names are disjoint")
PY
[ "$fail" -eq 0 ] && echo "COMPOSE CHECKS PASSED"
exit "$fail"
