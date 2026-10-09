# Gotchas (append-only)

## 2026-10-04: compose rejects a pre-created `designos-net`
Symptom: "network designos-net was found but has incorrect label". Cause: `data.yml` defines the network (not external). Fix: start `data.yml` first; every other project declares it `external: true`. On Node B create it once with `docker network create designos-net`. Smoke scripts follow this order.

## 2026-10-04: pgBackRest refuses TLS key files not owned by the postgres user
Symptom: `[042] key file ... must be owned by the 'postgres' user or root`. Fix: chown cert files to uid 999 (see `infra/scripts/backup-smoke.sh`, runbook `docs/runbooks/restore-test.md`).

## 2026-10-04: pg_hba blocks replication from Docker networks
`03-replication.sh` allows `REPLICATION_ALLOWED_CIDR` (default 10.88.0.0/24, the WireGuard subnet). CI/dev env sets `0.0.0.0/0` in `dev.env.example`.

## 2026-10-04: postgres_exporter adds a `server` label
Custom-query metrics look like `pg_replication_lag_seconds{server="..."} 0`; regexes must allow labels.

## 2026-10-04: `set -o pipefail` plus `cmd | grep -q` fails when cmd exits non-zero
Capture output first, then grep (replication smoke "writes refused" check).

## 2026-10-04: promtool alert tests need a 1m sample interval
Hourly samples go stale after 5 minutes, so `for:` alerts never fire in tests.

## 2026-10-04: collector 0.161 span metrics names
Series are `traces_span_metrics_*`, not a namespaced `calls_total`. Alloy needs `NETWORKS=1` on the read-only docker-socket-proxy.

## 2026-10-04: image build needs tsconfig.base.json
API runs TypeScript via tsx in the image; without the copied base config esbuild rejects parameter decorators.

## 2026-10-04: commit hook limits
Commit bodies: lines <= 100 chars, subject starts lowercase. Hook output is hidden if piped through grep; read it when a commit fails. Never `--no-verify`.

## 2026-10-04: macOS bash 3.2 and zsh quirks
No `${var^^}` or empty-array `"${a[@]}"` under `set -u` on macOS; `sed -i ''` required; zsh expands unquoted `--include=*.ts`. Tailscale SSH first connect prints a login check URL.
