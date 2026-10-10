#!/usr/bin/env bash
# S11 proof, run in CI: the real production shape on one machine. A repository server (Node B) speaking pgBackRest over TLS
# with client-certificate auth, a primary (Node A) archiving WAL into it, a full backup recorded in platform.backup_runs,
# then restore-test.sh doing a point-in-time recovery and proving a row written AFTER the target is absent.
# Not covered here (needs real accounts): the R2 repository and the WireGuard link.
set -uo pipefail
cd "$(dirname "$0")/../compose"
root="$(cd ../.. && pwd)"
TMP="$(mktemp -d)"; chmod 755 "$TMP"
ENVF="$PWD/node-a/dev.env.example"
export POSTGRES_IMAGE="${POSTGRES_IMAGE:-designos-postgres:ci}"
export PGBACKREST_REPO1_HOST=pgbackrest-repo PGBACKREST_REPO1_CIPHER_PASS="ci-only-passphrase-$$"
A="docker compose --env-file $ENVF -p designos-bk-a -f node-a/data.yml"
B="docker compose -p designos-bk-b -f node-b/backup.yml"
pass=0; failn=0
ok()  { echo "ok:   $1"; pass=$((pass+1)); }
bad() { echo "FAIL: $1"; failn=$((failn+1)); }
wait_for() { local end=$((SECONDS+$3)); while [ $SECONDS -lt $end ]; do if eval "$2" >/dev/null 2>&1; then ok "$1"; return 0; fi; sleep 2; done; bad "$1"; return 1; }
cleanup() { if [ "${KEEP:-0}" != 1 ]; then $A down -v >/dev/null 2>&1; $B down -v >/dev/null 2>&1; docker network rm designos-net >/dev/null 2>&1; rm -rf "$TMP" 2>/dev/null; fi; }
trap cleanup EXIT
P=designos-bk-a-postgres-1
psql_a() { docker exec -i $P psql -U designos_owner -d designos -v ON_ERROR_STOP=1 -Atq "$@"; }

# certificates: server side for Node B, client side for Node A (readable by the container user in CI)
bash "$root/infra/scripts/pgbackrest-certs.sh" "$TMP/certs" pgbackrest-repo >/dev/null && ok "certificates generated"
# pgBackRest insists that key files belong to the container's postgres user (or root), as they will on the real nodes
chmod -R a+rX "$TMP/certs"
docker run --rm -v "$TMP/certs:/c" --entrypoint sh "$POSTGRES_IMAGE" -c 'find /c -type f -exec chown postgres:postgres {} + && chmod 600 /c/server/server.key /c/client/client.key' || bad "certificate ownership"
printf 'PGBACKREST_REPO1_HOST=%s\nPGBACKREST_REPO1_CIPHER_PASS=%s\n' "$PGBACKREST_REPO1_HOST" "$PGBACKREST_REPO1_CIPHER_PASS" >"$TMP/pgbackrest.env"

# The primary goes first because data.yml creates designos-net; archiving fails (and retries) until the repository is up.
CLIENT_TLS="$TMP/certs/client"; SERVER_TLS="$TMP/certs/server"
export PGBACKREST_ENV_FILE="$TMP/pgbackrest.env" PG_ARCHIVE_COMMAND="pgbackrest --stanza=designos archive-push %p"
out=$(PGBACKREST_TLS_DIR="$CLIENT_TLS" $A up -d --wait postgres 2>&1) || { bad "primary starts"; echo "$out" | tail -20; $A logs --tail 40 postgres; exit 1; }
ok "primary started with pgBackRest archiving"
out=$(PGBACKREST_TLS_DIR="$SERVER_TLS" $B up -d 2>&1) || { bad "repository server starts"; echo "$out" | tail -20; $B logs --tail 30; exit 1; }
ok "repository server started"
export PGBACKREST_TLS_DIR="$CLIENT_TLS"

# apply the real migrations so platform.backup_runs and the audit table exist exactly as in production
for f in "$root"/packages/db/migrations/*.sql; do psql_a <"$f" >/dev/null 2>&1 || { bad "migration $(basename "$f")"; break; }; done
ok "migrations applied"
# Until here the repository had no stanza, so every background WAL push failed. That must not touch the database:
# with PostgreSQL as process 1 of its container, each failed push restarted it (found on 2026-10-10).
if docker logs "$P" 2>&1 | grep -q "terminating any other active server processes"; then bad "the database kept running while archiving failed"; else ok "the database kept running while archiving failed"; fi

PG_CONTAINER=$P bash "$root/infra/scripts/backup-init.sh" >"$TMP/init.log" 2>&1 && ok "stanza created and 'pgbackrest check' passes over TLS" || { bad "stanza create/check"; tail -30 "$TMP/init.log"; }

psql_a -c "CREATE TABLE public.bk_smoke(id int primary key, note text); INSERT INTO public.bk_smoke VALUES (1,'before backup')" >/dev/null
PG_CONTAINER=$P bash "$root/infra/scripts/backup-run.sh" full >"$TMP/full.log" 2>&1 && ok "full backup completed" || { bad "full backup"; tail -30 "$TMP/full.log"; }
[ "$(psql_a -c "select count(*) from platform.backup_runs where kind='full' and result='ok' and finished_at is not null")" = 1 ] && ok "full backup recorded in platform.backup_runs" || bad "full backup recorded in platform.backup_runs"

psql_a -c "INSERT INTO public.bk_smoke VALUES (2,'after backup, before target')" >/dev/null
sleep 2
target=$(psql_a -c "select to_char(now() at time zone 'utc','YYYY-MM-DD HH24:MI:SS')||'+00'")
sleep 2
psql_a -c "INSERT INTO public.bk_smoke VALUES (3,'after the target'); select pg_switch_wal()" >/dev/null
PG_CONTAINER=$P bash "$root/infra/scripts/backup-run.sh" diff >"$TMP/diff.log" 2>&1 && ok "differential backup completed" || { bad "differential backup"; tail -20 "$TMP/diff.log"; }
psql_a -c "select pg_switch_wal()" >/dev/null
wait_for "WAL archive caught up" "[ \"\$(docker exec -u postgres $P pgbackrest --stanza=designos check >/dev/null 2>&1; echo \$?)\" = 0 ]" 60

# restore on 'Node B': point-in-time to the target, assert rows 1 and 2 exist and row 3 does not
repo_vol="designos-bk-b_repo"
POSTGRES_IMAGE="$POSTGRES_IMAGE" REPO_VOLUME="$repo_vol" PGBACKREST_REPO1_CIPHER_PASS="$PGBACKREST_REPO1_CIPHER_PASS" \
TARGET_TIME="$target" MIN_TENANTS=0 STATE_DIR="$TMP/state" \
EXTRA_CHECK_SQL="select string_agg(id::text, ',' order by id) from public.bk_smoke" EXTRA_CHECK_EXPECT="1,2" \
RECORD_COMMAND="docker exec -i $P psql -U designos_owner -d designos -v ON_ERROR_STOP=1" \
  bash "$root/infra/scripts/restore-test.sh" >"$TMP/restore.log" 2>&1 \
  && ok "restore test passed (point-in-time recovery excluded the later row)" || { bad "restore test"; cat "$TMP/restore.log"; }
[ "$(psql_a -c "select count(*) from platform.backup_runs where kind='restore_test' and result='ok'")" = 1 ] && ok "restore test recorded in platform.backup_runs" || bad "restore test recorded in platform.backup_runs"

# the restore test must be able to fail: a wrong passphrase may not look like success
if POSTGRES_IMAGE="$POSTGRES_IMAGE" REPO_VOLUME="$repo_vol" PGBACKREST_REPO1_CIPHER_PASS="wrong-passphrase" MIN_TENANTS=0 STATE_DIR="$TMP/state2" \
   bash "$root/infra/scripts/restore-test.sh" >"$TMP/restore-bad.log" 2>&1; then bad "restore test fails with a wrong passphrase"; else ok "restore test fails with a wrong passphrase"; fi

# a client without the right certificate must be refused by the repository server
docker run --rm --network designos-net -e PGBACKREST_REPO1_CIPHER_PASS -v "$TMP/certs/server:/etc/pgbackrest/tls:ro" --entrypoint sh "$POSTGRES_IMAGE" -c \
  "pgbackrest --stanza=designos --repo1-host=pgbackrest-repo --repo1-host-type=tls --repo1-host-port=8432 --repo1-host-ca-file=/etc/pgbackrest/tls/ca.crt --repo1-host-cert-file=/etc/pgbackrest/tls/server.crt --repo1-host-key-file=/etc/pgbackrest/tls/server.key --repo1-path=/var/lib/pgbackrest --pg1-path=/tmp info" >/dev/null 2>&1 \
  && bad "a certificate with another common name is refused" || ok "a certificate with another common name is refused"

echo "---- $pass passed, $failn failed"
if [ "$failn" -gt 0 ]; then
  echo "---- diagnostics"; docker ps -a --format '{{.Names}} {{.Status}}'
  echo "--- repo server"; docker logs --tail 40 designos-bk-b-pgbackrest-repo-1 2>&1
  echo "--- primary"; docker logs --tail 30 $P 2>&1
  echo "--- pgbackrest logs"; docker exec $P sh -c 'tail -n 40 /var/log/pgbackrest/*.log' 2>&1
  exit 1
fi
echo "BACKUP SMOKE PASSED"
