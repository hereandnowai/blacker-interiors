#!/usr/bin/env bash
# Proves every guard fails on its negative fixture and passes on the clean repo.
set -euo pipefail
root="$(git rev-parse --show-toplevel)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
cp -R "$root/tooling" "$root/config" "$root/docs" "$tmp/" 2>/dev/null
rm -rf "$tmp/tooling/fixtures"
( cd "$tmp" && git init -q && git add -A && git -c user.name=t -c user.email=t@t commit -qm init )
expect_fail() { # $1 fixture, $2 dest path, $3 guard
  cp "$root/tooling/fixtures/$1" "$tmp/$2"
  ( cd "$tmp" && git add -A && if bash "tooling/$3.sh" >/dev/null 2>&1; then echo "FAIL: $3 did not fail on $1"; exit 1; else echo "ok: $3 fails on $1"; fi && git rm -q --cached "$2" >/dev/null && rm "$2" )
}
expect_fail bad-model-id.py apps_bad.py scan-model-ids
expect_fail bad-ai-import.py apps_bad2.py scan-ai-imports
expect_fail bad-langsmith.env.example .env.example check-langsmith
expect_fail bad-hostname.ts bad.ts check-hostnames
mkdir -p "$tmp/packages/db/migrations" && expect_fail bad-cross-arch.sql packages/db/migrations/9999_bad.sql check-cross-arch-sql
# allow-list drift: mutate the allow-list and expect failure
( cd "$tmp" && python3 - <<'PY'
import json; p="config/ai-models.allowlist.json"; d=json.load(open(p)); # id assembled at runtime so the scanner never sees a literal model id
d["providers"]["groq"]["models"].append("qwen" + "/" + "fake-drift-model"); json.dump(d, open(p,"w"))
PY
if bash tooling/check-allowlist.sh >/dev/null 2>&1; then echo "FAIL: check-allowlist accepted drift"; exit 1; else echo "ok: check-allowlist fails on drift"; fi )
# licences: a non-commercial licence fails, an AND-expression needs every part allowed, and the allowed forms pass
for bad in bad-licences.json bad-licences-and.json; do
  if LICENCES_JSON="$root/tooling/fixtures/$bad" bash "$root/tooling/check-licences.sh" >/dev/null 2>&1; then echo "FAIL: check-licences accepted $bad"; exit 1; else echo "ok: check-licences fails on $bad"; fi
done
LICENCES_JSON="$root/tooling/fixtures/good-licences.json" bash "$root/tooling/check-licences.sh" >/dev/null || { echo "FAIL: check-licences refused good-licences.json"; exit 1; }
echo "ok: check-licences passes on good-licences.json"
# schema freshness: the clean copy passes; a generated file edited by hand fails, and so does a schema changed without generating again
mkdir -p "$tmp/packages/floorplan/src"
cp -R "$root/packages/floorplan/schema" "$root/packages/floorplan/scripts" "$tmp/packages/floorplan/"
cp -R "$root/packages/floorplan/src/generated" "$tmp/packages/floorplan/src/"
# The same schemas are written for the Python AI worker: its generated models are part of the clean copy.
mkdir -p "$tmp/apps/ai-worker/src/designos_ai_worker"
cp -R "$root/apps/ai-worker/src/designos_ai_worker/generated" "$tmp/apps/ai-worker/src/designos_ai_worker/"
( cd "$tmp"
  bash tooling/check-schema-freshness.sh >/dev/null || { echo "FAIL: check-schema-freshness refused the clean copy"; exit 1; }
  echo "ok: check-schema-freshness passes on the clean copy"
  echo "# edited by hand" >> apps/ai-worker/src/designos_ai_worker/generated/plan_reading.py
  if bash tooling/check-schema-freshness.sh >/dev/null 2>&1; then echo "FAIL: check-schema-freshness accepted a generated Python model edited by hand"; exit 1; else echo "ok: check-schema-freshness fails on a generated Python model edited by hand"; fi
  node packages/floorplan/scripts/generate.mjs
  echo "// edited by hand" >> packages/floorplan/src/generated/floorplan.ts
  if bash tooling/check-schema-freshness.sh >/dev/null 2>&1; then echo "FAIL: check-schema-freshness accepted a generated file edited by hand"; exit 1; else echo "ok: check-schema-freshness fails on a generated file edited by hand"; fi
  node packages/floorplan/scripts/generate.mjs
  python3 - <<'PY'
import json; p="packages/floorplan/schema/floorplan.schema.json"; d=json.load(open(p)); d["properties"]["note"]={"type":"string","maxLength":10}; json.dump(d, open(p,"w"), indent=2)
PY
  if bash tooling/check-schema-freshness.sh >/dev/null 2>&1; then echo "FAIL: check-schema-freshness accepted a schema that was changed without generating again"; exit 1; else echo "ok: check-schema-freshness fails on a schema changed without generating again"; fi )
echo "GUARD SELF-TESTS PASSED"
