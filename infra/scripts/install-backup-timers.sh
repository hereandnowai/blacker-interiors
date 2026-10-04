#!/usr/bin/env bash
# S11: install the systemd timers. Run as root.
#   install-backup-timers.sh a     Node A: weekly full, nightly differential, six-hourly incremental backups
#   install-backup-timers.sh b     Node B: monthly restore test
# Reads /etc/designos/backup.env (Node A) or /etc/designos/restore-test.env (Node B): see docs/runbooks/restore-test.md.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
role="${1:?a or b}"; repo="$(cd "$(dirname "$0")/../.." && pwd)"
src="$repo/infra/systemd"
install -d /etc/designos /var/lib/node_exporter/textfile /var/lib/designos
if [ "$role" = a ]; then units="designos-backup@.service designos-backup-full.timer designos-backup-diff.timer designos-backup-incr.timer"; timers="designos-backup-full.timer designos-backup-diff.timer designos-backup-incr.timer"
else units="designos-restore-test.service designos-restore-test.timer"; timers="designos-restore-test.timer"; fi
for u in $units; do sed "s#@REPO@#$repo#g" "$src/$u" >"/etc/systemd/system/$u"; done
systemctl daemon-reload
for t in $timers; do systemctl enable --now "$t"; done
systemctl list-timers --no-pager 'designos-*'
