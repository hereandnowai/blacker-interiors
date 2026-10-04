#!/usr/bin/env bash
# Validates every observability config with the official checkers, in containers (no host installs).
# Image versions are the pins from docs/dependencies.md; override with PROM_IMAGE etc. when a pin cannot be pulled locally.
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; obs="$root/infra/observability"
PROM_IMAGE="${PROM_IMAGE:-prom/prometheus:v3.15.0}"
AM_IMAGE="${AM_IMAGE:-prom/alertmanager:v0.34.1}"
OTEL_IMAGE="${OTEL_IMAGE:-otel/opentelemetry-collector-contrib:0.161.0}"
LOKI_IMAGE="${LOKI_IMAGE:-grafana/loki:3.7.8}"
ALLOY_IMAGE="${ALLOY_IMAGE:-grafana/alloy:v1.20.1}"
rc=0; step() { echo "== $1"; }; fail() { echo "FAILED: $1"; rc=1; }
tmp="$(mktemp -d)"; chmod 755 "$tmp"; trap 'rm -rf "$tmp"' EXIT # containers run as an unprivileged user and must be able to read it
echo "dummy-token-for-validation" > "$tmp/metrics_token"; cp "$tmp/metrics_token" "$tmp/ntfy_token"; chmod 644 "$tmp/metrics_token" "$tmp/ntfy_token"

step "prometheus config"
docker run --rm -v "$obs/prometheus:/etc/prometheus:ro" -v "$tmp/metrics_token:/run/secrets/metrics_token:ro" \
  --entrypoint promtool "$PROM_IMAGE" check config /etc/prometheus/prometheus.yml || fail "promtool check config"
step "alert rules (syntax)"
docker run --rm -v "$obs/prometheus/rules:/rules:ro" --entrypoint promtool "$PROM_IMAGE" check rules /rules/alerts.yml || fail "promtool check rules"
step "alert rules (unit tests)"
docker run --rm -v "$obs/prometheus:/etc/prometheus:ro" --entrypoint promtool "$PROM_IMAGE" test rules /etc/prometheus/rule-tests/alerts.test.yml || fail "promtool test rules"
step "alertmanager config"
docker run --rm -v "$obs/alertmanager:/etc/alertmanager:ro" -v "$tmp/ntfy_token:/run/secrets/ntfy_token:ro" \
  --entrypoint amtool "$AM_IMAGE" check-config /etc/alertmanager/alertmanager.yml || fail "amtool check-config"
step "opentelemetry collector config"
docker run --rm -v "$obs/otel:/etc/otel:ro" "$OTEL_IMAGE" validate --config=/etc/otel/collector.yml || fail "otelcol validate"
step "loki config"
docker run --rm -v "$obs/loki:/etc/loki:ro" "$LOKI_IMAGE" -config.file=/etc/loki/loki.yml -verify-config || fail "loki verify-config"
step "alloy config"
if [ "$ALLOY_IMAGE" = skip ]; then echo "skipped (ALLOY_IMAGE=skip)"; else
  docker run --rm -v "$obs/alloy:/etc/alloy:ro" "$ALLOY_IMAGE" fmt /etc/alloy/config.alloy >/dev/null || fail "alloy fmt"
fi
step "grafana dashboards: structure, and every PromQL query parses"
python3 - "$obs/grafana" "$tmp" <<'PY' || fail "dashboard json"
import json, glob, sys, re
root, tmp = sys.argv[1], sys.argv[2]
exprs = []
for f in glob.glob(root + "/dashboards/*.json"):
    d = json.load(open(f)); assert d.get("uid") and d.get("title") and d.get("panels"), f
    uids = [p["id"] for p in d["panels"]]; assert len(uids) == len(set(uids)), "duplicate panel ids in " + f
    for p in d["panels"]:
        if p.get("datasource", {}).get("type") == "prometheus":
            exprs += [t["expr"] for t in p["targets"]]
    print("ok", f.split("/")[-1], len(d["panels"]), "panels,", len(exprs), "promql queries")
# Grafana substitutes these before querying; use plausible values so promtool can parse the rest.
rules = {"groups": [{"name": "dash", "rules": [{"record": f"dash:q{i}", "expr": re.sub(r"\$__rate_interval|\$__interval", "5m", e)} for i, e in enumerate(exprs)]}]}
json.dump(rules, open(tmp + "/dashboard-queries.yml", "w"))
import os; os.chmod(tmp + "/dashboard-queries.yml", 0o644)
PY
docker run --rm -v "$tmp:/work:ro" --entrypoint promtool "$PROM_IMAGE" check rules /work/dashboard-queries.yml || fail "dashboard promql"
[ $rc -eq 0 ] && echo "OBSERVABILITY CONFIGS VALID" || echo "OBSERVABILITY CONFIG CHECKS FAILED"
exit $rc
