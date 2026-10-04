#!/usr/bin/env bash
# Creates dev-only placeholder secrets for the observability stack in a git-ignored directory and prints the path.
set -euo pipefail
dir="${1:-$(cd "$(dirname "$0")/../.." && pwd)/.dev-secrets/obs}"
mkdir -p "$dir"; chmod 700 "$dir"
for f in metrics_token ntfy_token grafana_admin_password; do [ -f "$dir/$f" ] || openssl rand -hex 16 > "$dir/$f"; done
echo "$dir"
