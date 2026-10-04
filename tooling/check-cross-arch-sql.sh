#!/usr/bin/env bash
# ADR-0007 addendum: Node A (x86-64) streams physical WAL to Node B (ARM64), and backups taken on one are restored
# on the other. PostgreSQL's `char` is signed on x86 and unsigned on ARM, so index types whose on-disk order or
# hashing depends on it (pg_trgm, ltree, hstore GiST/GIN, intarray) can return wrong answers after replication or
# restore across the two. Until the cross-architecture drill (S12) clears a specific use, these are blocked.
# Allowed: btree, hash on text/int types, GIN on jsonb/tsvector/arrays, BRIN, built-in full-text search.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
hits=$(git ls-files 'packages/db/migrations/*.sql' 'infra/compose/**/initdb/*' | xargs -r grep -nEi \
  'CREATE EXTENSION[^;]*\b(pg_trgm|ltree|hstore|intarray|cube|seg|btree_gist)\b|gin_trgm_ops|gist_trgm_ops|\bltree\b' 2>/dev/null || true)
if [ -n "$hits" ]; then
  echo "CROSS-ARCHITECTURE HAZARD (x86 primary, ARM standby): char-signedness-dependent extension or index in SQL:"
  echo "$hits"
  echo "Use btree, GIN on jsonb/tsvector, or built-in full-text search; or clear the use in the S12 drill and amend ADR-0007."
  exit 1
fi
echo "cross-architecture sql check ok"
