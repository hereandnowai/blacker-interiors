# The same image runs the primary on Node A and the standby on Node B: stock PostgreSQL plus pgBackRest, so WAL
# archiving (archive_command) and the standby's restore_command work inside the database container (ADR-0008).
# PGDG's apt repository is already configured in the official image, so pgbackrest comes from there.
ARG POSTGRES_VERSION=18.6-bookworm
FROM postgres:${POSTGRES_VERSION}
RUN apt-get update \
 && apt-get install -y --no-install-recommends pgbackrest \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /etc/pgbackrest/conf.d /var/log/pgbackrest /var/spool/pgbackrest /var/lib/pgbackrest \
 && chown postgres:postgres /var/log/pgbackrest /var/spool/pgbackrest /var/lib/pgbackrest \
 && pgbackrest version
