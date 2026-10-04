# Backups and the restore test (S11)

## What runs

| What | Where | When | Recorded as |
| --- | --- | --- | --- |
| WAL archiving to Node B (and R2) | Node A, inside the database container | continuous, forced at least every 60 s | pgBackRest `check` |
| Full backup, repo 1 and R2 | Node A, systemd timer | Sunday 02:00 IST | `platform.backup_runs` kind `full` |
| Differential backup | Node A | Monday to Saturday 02:00 IST | kind `diff` |
| Incremental backup | Node A | 08:00, 14:00, 20:00 IST | kind `incr` |
| Restore test | Node B | first Saturday of the month, 04:00 IST | kind `restore_test` |

Retention: repo 1 keeps 2 full backups and 14 differentials, plus the WAL they need. R2 keeps 1 full backup and its WAL.
pgBackRest alone deletes old backups. The bucket's lifecycle rules are guardrails only (OpenTofu, `infra/tofu/cloudflare`).

Alerts (Prometheus rules in `infra/observability/prometheus/rules/alerts.yml`): no full backup in 8 days, restore test older than 35 days,
the latest restore test failed, R2 usage above 80% of 10 GB, replication lag above 5 minutes.

## One-time setup

1. **Passphrases and certificates.** Generate two passphrases (repo 1, repo 2) and keep them in your password manager and offline copy.
   Without them the encrypted backups cannot be read, by anyone.
   `infra/scripts/pgbackrest-certs.sh <dir> 10.88.0.2` creates the CA and the Node B and Node A certificates. Keep `ca.key` offline.
   Put `server/` on Node B and `client/` on Node A, then `chown -R 999:999` them (the database user inside the image) and keep keys at mode 600.
2. **Node B repository.** In `node-b.env`: `PGBACKREST_REPO1_CIPHER_PASS`, `PGBACKREST_TLS_DIR`, `WIREGUARD_ADDR`.
   `docker compose --env-file node-b.env -f infra/compose/node-b/backup.yml up -d`.
3. **Node A.** Create the env file named by `PGBACKREST_ENV_FILE` (decrypted from sops at deploy) containing
   `PGBACKREST_REPO1_HOST=10.88.0.2` and `PGBACKREST_REPO1_CIPHER_PASS`. Set `PGBACKREST_TLS_DIR`, and
   `PG_ARCHIVE_COMMAND=pgbackrest --stanza=designos archive-push %p`. Recreate the database container.
4. **R2 (needs your Cloudflare token).** Create an R2 API token limited to the `designos-backups` bucket. Add
   `PGBACKREST_REPO2_S3_ENDPOINT`, `PGBACKREST_REPO2_S3_KEY`, `PGBACKREST_REPO2_S3_KEY_SECRET`, `PGBACKREST_REPO2_CIPHER_PASS`
   to the same env file and set `PGBACKREST_R2_CONF=./pgbackrest/r2.conf`.
5. **Initialise.** `infra/scripts/backup-init.sh --full` creates the stanza, checks archiving to every repository, and takes the first full backup.
6. **Timers.** On Node A `sudo infra/scripts/install-backup-timers.sh a`. On Node B create `/etc/designos/restore-test.env` with
   `POSTGRES_IMAGE`, `REPO_VOLUME=designos-backup_repo`, `PGBACKREST_REPO1_CIPHER_PASS`, `RECORD_COMMAND` (see the header of
   `infra/scripts/restore-test.sh`), then `sudo infra/scripts/install-backup-timers.sh b`.

## Running a restore test by hand

```
POSTGRES_IMAGE=... REPO_VOLUME=designos-backup_repo PGBACKREST_REPO1_CIPHER_PASS=... \
TARGET_TIME='2026-10-03 23:00:00+00' infra/scripts/restore-test.sh
```

It restores into a scratch directory, starts a throwaway PostgreSQL on port 5433 with no network access, then checks:
the restore completed, `pg_amcheck` finds no corruption, tenants are present, the newest audit event is recent (or not later than the target),
and with no tenant context the application role sees no rows in any tenant table. It deletes the scratch directory and records the result.
Exit code 0 means every check passed.

## Recovering for real

1. Stop writes (stop `api` and `worker`).
2. On the recovery host: `pgbackrest --stanza=designos --type=time --target='<time>' --target-action=promote restore` into an empty data directory.
   Use `--type=immediate` to stop at the end of the backup, or omit the type to replay all available WAL.
3. Start PostgreSQL, run the checks above by hand, point the application at it.
4. Rebuild the standby afterwards (`docs/runbooks/node-b-bringup.md`, step 5).

## What CI proves and what it cannot

CI runs the full path on one machine: TLS repository with client-certificate authentication, archiving, full and differential backups,
a point-in-time restore that must contain the row written before the target and not the row written after it, a restore that must fail with a
wrong passphrase, and a client with the wrong certificate being refused. It cannot prove the R2 repository, the WireGuard link,
or a restore on ARM of a backup taken on x86. The first real restore test on Node B covers those; treat the first run as part of the S12 drill.
