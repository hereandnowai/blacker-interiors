#!/usr/bin/env bash
# ADR-0012: the checks generated from packages/floorplan/schema/*.schema.json must be what the schemas generate now,
# and nobody edits them by hand. Both sides are checked here: Zod (TypeScript, `packages/floorplan/src/generated`)
# and, for the schemas the AI worker reads answers with, Pydantic (`apps/ai-worker/.../generated`).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
if [ ! -d packages/floorplan/schema ]; then echo "schema freshness: nothing to check yet"; exit 0; fi
node packages/floorplan/scripts/generate.mjs --check
count=$(find packages/floorplan/schema -name '*.schema.json' | wc -l | tr -d ' ')
echo "schema freshness ok ($count schema)"
