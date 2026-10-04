#!/usr/bin/env bash
# Oracle's Always Free A1 (ARM) shape is frequently "Out of host capacity". A failed apply creates nothing and costs
# nothing, so retry until a slot opens. Run from a terminal you can leave open; stop with Ctrl-C.
#
#   infra/scripts/oracle-a1-retry.sh [minutes-between-attempts]      (default 5)
#
# Needs OCI credentials (oci setup config) and infra/tofu/oracle/terraform.tfvars.
set -uo pipefail
cd "$(dirname "$0")/../tofu/oracle"
wait_min="${1:-5}"
tofu init -input=false >/dev/null
attempt=0
while true; do
  attempt=$((attempt+1))
  echo "attempt $attempt at $(date '+%F %T')"
  out=$(tofu apply -auto-approve -input=false 2>&1) && { echo "$out" | tail -15; echo "Node B created."; exit 0; }
  if echo "$out" | grep -qiE "out of host capacity|OutOfHostCapacity|Out of capacity"; then
    echo "no A1 capacity yet; waiting ${wait_min} min (try another availability_domain_index if the region has several)"
  else
    echo "$out" | tail -25; echo "Stopping: this is not a capacity error." >&2; exit 1
  fi
  sleep $((wait_min*60))
done
