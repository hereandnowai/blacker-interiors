#!/usr/bin/env bash
# ADR-0012: generated Zod/Pydantic must match packages/floorplan/schema/*.schema.json. No-op until Phase 3 creates them.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
if [ ! -d packages/floorplan/schema ]; then echo "schema freshness: nothing to check yet"; exit 0; fi
echo "schema freshness: generators not wired yet (Phase 3)"; exit 1
