#!/usr/bin/env bash
# S11: one-time (idempotent) initialisation of the pgBackRest stanza, then verification of archiving and every repository.
#   backup-init.sh [--full]     --full also takes the first full backup on repo1 (and repo2 if configured)
set -euo pipefail
C="${PG_CONTAINER:-designos-data-postgres-1}"; STANZA="${STANZA:-designos}"
pgb() { docker exec -u postgres "$C" pgbackrest --stanza="$STANZA" "$@"; }
pgb stanza-create
docker exec "$C" psql -U designos_owner -d designos -Atc "select pg_switch_wal()" >/dev/null
pgb check
echo "stanza $STANZA created and verified (archiving works to every configured repository)"
[ "${1:-}" = "--full" ] && exec "$(dirname "$0")/backup-run.sh" full
exit 0
