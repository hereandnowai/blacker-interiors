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
# the monthly restore test only ever lands on a Saturday between the 1st and the 7th, local time in Kolkata
python3 - "$(systemd-analyze calendar --iterations=24 "$(cal designos-restore-test.timer)")" <<'PY' || fail=1
import re, sys
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
dates = re.findall(r"(?:Next elapse|Iteration #\d+):\s+\w{3} (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) UTC", sys.argv[1])
bad = []
for d in dates:
    k = datetime.strptime(d, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc).astimezone(ZoneInfo("Asia/Kolkata"))
    if not (k.weekday() == 5 and k.day <= 7 and k.hour == 4):
        bad.append(str(k))
if not dates or bad:
    print("FAIL: restore test dates are wrong:", bad or "none parsed"); sys.exit(1)
print(f"ok: restore test always falls on the first Saturday at 04:00 IST ({len(dates)} dates checked)")
PY
for f in "$dir"/*.service; do grep -q '^ExecStart=@REPO@/infra/scripts/' "$f" && echo "ok: $(basename "$f") calls a script in the repo" || { echo "FAIL: $f"; fail=1; }; done
[ "$fail" -eq 0 ] && echo "SYSTEMD CHECKS PASSED"
exit "$fail"
