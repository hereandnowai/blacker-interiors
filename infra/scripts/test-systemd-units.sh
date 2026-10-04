#!/usr/bin/env bash
# Checks the backup schedules parse and mean what the runbook says (needs systemd-analyze, present on the CI runner).
set -euo pipefail
dir="$(cd "$(dirname "$0")/../systemd" && pwd)"
fail=0
cal() { grep -h '^OnCalendar=' "$dir/$1" | cut -d= -f2-; }
next() { systemd-analyze calendar --iterations="$2" "$1" | awk '/Next elapse|Iteration/ {getline; print}' ; }
for t in designos-backup-full designos-backup-diff designos-backup-incr designos-restore-test; do
  c="$(cal $t.timer)"; if systemd-analyze calendar "$c" >/dev/null 2>&1; then echo "ok: $t schedule parses ($c)"; else echo "FAIL: $t schedule: $c"; fail=1; fi
done
# the monthly restore test only ever lands on a Saturday between the 1st and the 7th
out="$(systemd-analyze calendar --iterations=24 "$(cal designos-restore-test.timer)")"
bad=$(echo "$out" | grep -E "(Next elapse|Iteration #[0-9]+):" | grep -vE "^\s*(Next elapse|Iteration #[0-9]+): Sat [0-9]{4}-[0-9]{2}-0[1-7] " || true)
[ -z "$bad" ] && echo "ok: restore test always falls on the first Saturday" || { echo "FAIL: unexpected dates:"; echo "$bad"; fail=1; }
for f in "$dir"/*.service; do grep -q '^ExecStart=@REPO@/infra/scripts/' "$f" && echo "ok: $(basename "$f") calls a script in the repo" || { echo "FAIL: $f"; fail=1; }; done
[ "$fail" -eq 0 ] && echo "SYSTEMD CHECKS PASSED"
exit "$fail"
