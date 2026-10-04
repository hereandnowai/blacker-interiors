#!/usr/bin/env bash
# S11: prove the backups restore. Runs on Node B (monthly, first Saturday) against the local pgBackRest repository:
# restores into a scratch directory, starts a throwaway PostgreSQL on port 5433, checks it, records the result, deletes it.
# A restore that has never been tried is not a backup.
#
#   restore-test.sh                      restore to the end of the archive
#   TARGET_TIME='2026-10-03 23:00:00+00' restore-test.sh      point-in-time recovery
#
# Environment (all optional unless noted):
#   POSTGRES_IMAGE   image with pgBackRest (required)           REPO_VOLUME  docker volume holding the repository (required)
#   PGBACKREST_REPO1_CIPHER_PASS  repository passphrase (required)
#   STANZA (designos)  MIN_TENANTS (1)  MAX_AUDIT_AGE_HOURS (72, ignored when TARGET_TIME is set)
#   EXTRA_CHECK_SQL + EXTRA_CHECK_EXPECT   one more assertion, used by the CI proof of point-in-time recovery
#   RECORD_COMMAND   command that reads SQL on stdin and runs it on the live primary (default: none, result goes to the log
#                    and to $STATE_DIR/restore-test-last.json). Example on Node B:
#                    RECORD_COMMAND='docker run --rm -i $POSTGRES_IMAGE psql postgresql://designos_owner:PW@10.88.0.1:5433/designos -v ON_ERROR_STOP=1'
#   KEEP=1           keep the scratch directory for inspection
set -uo pipefail
: "${POSTGRES_IMAGE:?}"; : "${REPO_VOLUME:?}"; : "${PGBACKREST_REPO1_CIPHER_PASS:?}"
here="$(cd "$(dirname "$0")" && pwd)"
STANZA="${STANZA:-designos}"; STATE_DIR="${STATE_DIR:-/var/lib/designos}"; mkdir -p "$STATE_DIR" 2>/dev/null || STATE_DIR="$(mktemp -d)"
WORK="$(mktemp -d "${TMPDIR:-/var/tmp}/designos-restore.XXXXXX")"
RESTORE_CONF="${RESTORE_CONF:-$here/../compose/node-b/pgbackrest/restore.conf}"
name="designos-restore-test-$$"
start=$(date +%s); checks=(); failed=0
note() { checks+=("$1"); }
fail() { failed=1; note "FAIL: $1"; echo "FAIL: $1" >&2; }
pass() { note "ok: $1"; echo "ok:   $1"; }

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1
  if [ "${KEEP:-0}" != 1 ]; then docker run --rm -v "$WORK:/w" --entrypoint sh "$POSTGRES_IMAGE" -c 'rm -rf /w/* /w/.[!.]*' >/dev/null 2>&1; rm -rf "$WORK"; fi
}
trap cleanup EXIT

target_args=()
if [ -n "${TARGET_TIME:-}" ]; then target_args=(--type=time "--target=$TARGET_TIME" --target-action=promote); fi

# One container does everything so the scratch cluster never touches the network or the live database.
docker run -d --name "$name" --user root --entrypoint sleep \
  -e PGBACKREST_REPO1_CIPHER_PASS \
  -v "$REPO_VOLUME:/var/lib/pgbackrest:ro" -v "$WORK:/scratch" \
  -v "$RESTORE_CONF:/etc/pgbackrest/pgbackrest.conf:ro" "$POSTGRES_IMAGE" 3600 >/dev/null || { echo "cannot start the restore container" >&2; exit 2; }
dx() { docker exec "$@"; }
dxp() { docker exec -u postgres "$name" "$@"; }

dx "$name" sh -c 'mkdir -p /scratch/pgdata && chown -R postgres:postgres /scratch && chmod 700 /scratch/pgdata'
if out=$(dxp pgbackrest --stanza="$STANZA" "${target_args[@]}" --archive-mode=off restore 2>&1); then pass "pgbackrest restore completed"; else fail "pgbackrest restore: $(echo "$out" | tail -5 | tr '\n' ' ')"; fi

if [ $failed -eq 0 ]; then
  dxp pg_ctl -D /scratch/pgdata -o "-p 5433 -c listen_addresses='' -c unix_socket_directories=/tmp -c archive_mode=off" -l /tmp/pg.log -w -t 300 start >/dev/null 2>&1 \
    && pass "scratch PostgreSQL started" || { fail "scratch PostgreSQL did not start: $(dx "$name" tail -5 /tmp/pg.log 2>/dev/null | tr '\n' ' ')"; }
fi
q() { dxp psql -h /tmp -p 5433 -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atq -c "$1"; }

if [ $failed -eq 0 ]; then
  for _ in $(seq 1 60); do [ "$(q 'select pg_is_in_recovery()' 2>/dev/null)" = f ] && break; sleep 2; done
  [ "$(q 'select pg_is_in_recovery()' 2>/dev/null)" = f ] && pass "recovery finished and the cluster is writable" || fail "recovery did not finish"
fi

if [ $failed -eq 0 ]; then
  if out=$(dxp pg_amcheck -h /tmp -p 5433 -U designos_owner -d designos --install-missing --heapallindexed 2>&1); then pass "pg_amcheck found no corruption"; else fail "pg_amcheck: $(echo "$out" | tail -3 | tr '\n' ' ')"; fi

  tenants=$(q 'select count(*) from platform.tenants' 2>/dev/null || echo -1)
  [ "$tenants" -ge "${MIN_TENANTS:-1}" ] && pass "tenants restored ($tenants)" || fail "tenant count $tenants is below ${MIN_TENANTS:-1}"

  if [ -z "${TARGET_TIME:-}" ]; then
    age=$(q "select coalesce(round(extract(epoch from now() - max(created_at))/3600), 0) from app.audit_events" 2>/dev/null || echo 99999)
    [ "$age" -le "${MAX_AUDIT_AGE_HOURS:-72}" ] && pass "newest audit event is ${age} h old" || fail "newest audit event is ${age} h old (limit ${MAX_AUDIT_AGE_HOURS:-72})"
  else
    late=$(q "select count(*) from app.audit_events where created_at > '$TARGET_TIME'::timestamptz" 2>/dev/null || echo -1)
    [ "$late" = 0 ] && pass "no audit event is later than the recovery target" || fail "$late audit events are later than the recovery target"
  fi

  # Row-level security must survive a restore: with no tenant context the application role sees nothing in any tenant table.
  leaks=$(q "
    DO \$\$ DECLARE r record; n bigint; bad text := '';
    BEGIN
      SET LOCAL ROLE designos_app;
      FOR r IN SELECT table_schema, table_name FROM information_schema.columns WHERE column_name='tenant_id' AND table_schema='app' LOOP
        EXECUTE format('SELECT count(*) FROM %I.%I', r.table_schema, r.table_name) INTO n;
        IF n <> 0 THEN bad := bad || r.table_name || ' '; END IF;
      END LOOP;
      IF bad <> '' THEN RAISE EXCEPTION 'visible without tenant context: %', bad; END IF;
    END \$\$;" 2>&1) && pass "row-level security holds without a tenant context" || fail "row-level security: $(echo "$leaks" | tail -2 | tr '\n' ' ')"

  if [ -n "${EXTRA_CHECK_SQL:-}" ]; then
    got=$(q "$EXTRA_CHECK_SQL" 2>&1)
    [ "$got" = "${EXTRA_CHECK_EXPECT:-}" ] && pass "extra check returned '$got'" || fail "extra check returned '$got', expected '${EXTRA_CHECK_EXPECT:-}'"
  fi
  dxp pg_ctl -D /scratch/pgdata -m fast -w stop >/dev/null 2>&1
fi

secs=$(( $(date +%s) - start )); result=ok; [ $failed -eq 0 ] || result=failed
summary=$(printf '%s\n' "${checks[@]}" | python3 -c 'import sys,json; print(json.dumps([l.rstrip("\n") for l in sys.stdin]))')
printf '{"result":"%s","seconds":%s,"target":"%s","checks":%s}\n' "$result" "$secs" "${TARGET_TIME:-end of archive}" "$summary" >"$STATE_DIR/restore-test-last.json"
if [ -n "${RECORD_COMMAND:-}" ]; then
  details=$(python3 -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1]))).replace("\x27","\x27\x27"))' "$STATE_DIR/restore-test-last.json")
  printf "INSERT INTO platform.backup_runs(kind, started_at, finished_at, result, details) VALUES ('restore_test', now() - interval '%s seconds', now(), '%s', '%s'::jsonb);\n" "$secs" "$result" "$details" \
    | eval "$RECORD_COMMAND" >/dev/null 2>&1 && echo "recorded in platform.backup_runs" || { echo "could not record the result on the primary; see $STATE_DIR/restore-test-last.json" >&2; [ $failed -eq 0 ] && failed=3; }
fi
echo "restore test $result in ${secs}s"
exit $failed
