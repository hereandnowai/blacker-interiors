#!/usr/bin/env bash
# S11: run one pgBackRest backup of the Node A database and record it in platform.backup_runs, which drives the
# BackupMissing alert and the super-admin health page. Called by the systemd timers (infra/systemd).
#
#   backup-run.sh <full|diff|incr> [repo-number ...]
#   default repos: 1; for `full`, also 2 when R2 is configured (BACKUP_REPOS overrides)
#
# Also writes the approximate R2 usage for node-exporter's textfile collector and the platform quota counter,
# so the 8 GB alert (80% of the 10 GB free tier) fires before Cloudflare would ever bill anything.
set -uo pipefail
kind="${1:?full|diff|incr}"; shift || true
case "$kind" in full|diff|incr) ;; *) echo "kind must be full, diff or incr" >&2; exit 64;; esac
C="${PG_CONTAINER:-designos-data-postgres-1}"; STANZA="${STANZA:-designos}"
TEXTFILE_DIR="${TEXTFILE_DIR:-}"            # node-exporter textfile directory, e.g. /var/lib/node_exporter/textfile
R2_CAP_BYTES="${R2_CAP_BYTES:-10737418240}" # 10 GB free tier
repos=("$@")
if [ ${#repos[@]} -eq 0 ]; then
  repos=(1)
  if [ "$kind" = full ] && docker exec "$C" test -s /etc/pgbackrest/conf.d/r2.conf 2>/dev/null \
     && docker exec "$C" grep -q '^repo2-type' /etc/pgbackrest/conf.d/r2.conf 2>/dev/null; then repos+=(2); fi
fi
[ -n "${BACKUP_REPOS:-}" ] && read -r -a repos <<<"$BACKUP_REPOS"

sql() { docker exec -i "$C" psql -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atq "$@"; }
run_id=$(sql -c "INSERT INTO platform.backup_runs(kind, details) VALUES ('$kind', jsonb_build_object('repos','[${repos[*]}]'::text)) RETURNING id") \
  || { echo "cannot record the run (is the database up?)" >&2; run_id=""; }
start=$(date +%s); rc=0; detail=""
for r in "${repos[@]}"; do
  echo "== pgbackrest backup type=$kind repo=$r"
  if out=$(docker exec -u postgres "$C" pgbackrest --stanza="$STANZA" --type="$kind" --repo="$r" backup 2>&1); then
    detail+="repo$r:ok "
  else
    rc=1; detail+="repo$r:failed "; echo "$out" | tail -20 >&2
  fi
done
secs=$(( $(date +%s) - start ))

# Approximate bytes in R2: sum of each backup's own repository size, plus 25% for the WAL archive pgBackRest does not report.
if printf '%s\n' "${repos[@]}" | grep -qx 2; then
  bytes=$(docker exec -u postgres "$C" pgbackrest --stanza="$STANZA" --repo=2 --output=json info 2>/dev/null | python3 -c '
import sys, json
try:
    d = json.load(sys.stdin)
    total = sum(b["info"]["repository"]["delta"] for s in d for b in s.get("backup", []))
    print(int(total * 1.25))
except Exception:
    print(-1)')
  if [ "${bytes:--1}" -ge 0 ]; then
    sql -c "INSERT INTO platform.quota_counters(tenant_id, scope, key, period, used, cap) VALUES (NULL,'r2','backup_bytes','total',$bytes,$R2_CAP_BYTES)
            ON CONFLICT (COALESCE(tenant_id,'00000000-0000-0000-0000-000000000000'::uuid), scope, key, period)
            DO UPDATE SET used=EXCLUDED.used, cap=EXCLUDED.cap, updated_at=now(), alerted_80 = (EXCLUDED.used*10 >= EXCLUDED.cap*8)" >/dev/null || true
    if [ -n "$TEXTFILE_DIR" ]; then
      tmp="$(mktemp "$TEXTFILE_DIR/.designos_r2.XXXXXX")"
      { echo "# HELP designos_r2_backup_bytes Approximate bytes of backups stored in R2 (WAL included as a 25% allowance)."
        echo "# TYPE designos_r2_backup_bytes gauge"; echo "designos_r2_backup_bytes $bytes"
        echo "# HELP designos_r2_backup_cap_bytes R2 free-tier storage cap."
        echo "# TYPE designos_r2_backup_cap_bytes gauge"; echo "designos_r2_backup_cap_bytes $R2_CAP_BYTES"; } >"$tmp"
      chmod 644 "$tmp"; mv "$tmp" "$TEXTFILE_DIR/designos_r2.prom"
    fi
  fi
fi

result=ok; [ $rc -eq 0 ] || result=failed
[ -n "$run_id" ] && sql -c "UPDATE platform.backup_runs SET finished_at=now(), result='$result',
  details = details || jsonb_build_object('seconds',$secs,'outcome','${detail% }') WHERE id='$run_id'" >/dev/null
echo "backup $kind finished: $result in ${secs}s (${detail% })"
exit $rc
