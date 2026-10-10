#!/usr/bin/env bash
# Zero-cost rule: every installed npm package must carry an allow-listed SPDX licence. Unknown or non-commercial licences fail.
# Every workspace package is checked (--recursive): without it only the root package's own dependencies are listed,
# and what the apps and packages pull in goes unseen. LICENCES_JSON names a listing to judge instead (guard self-test).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
if [ -n "${LICENCES_JSON:-}" ]; then
  cp "$LICENCES_JSON" "$tmp"; from_install=0
else
  [ -f pnpm-lock.yaml ] || { echo "no lockfile yet; skipping"; exit 0; }
  pnpm licenses list --recursive --json --long >"$tmp" 2>/dev/null || true
  from_install=1
fi
LIC_JSON="$tmp" FROM_INSTALL="$from_install" python3 - <<'PY'
import json, sys, re, os
# EPL-2.0: OSI-approved, free for commercial use; weak copyleft on the library's own files, which are used unmodified
# (elkjs, a transitive dependency of the Prisma CLI's Studio; see docs/dependencies.md).
allowed = {"MIT","ISC","BSD-2-Clause","BSD-3-Clause","Apache-2.0","0BSD","Unlicense","CC0-1.0","MPL-2.0","Python-2.0","BlueOak-1.0.0","CC-BY-4.0","CC-BY-3.0","Zlib","WTFPL","MIT-0","Artistic-2.0","PostgreSQL","OFL-1.1","LGPL-3.0-or-later","EPL-2.0"}
def ok(expr):
    e = expr.strip()
    while e.startswith("(") and e.endswith(")"): e = e[1:-1].strip()
    if e in allowed: return True
    # "A OR B": free to choose, so one allowed alternative is enough. "A AND B": both apply, so both must be allowed.
    if re.search(r"\s+OR\s+", e, flags=re.I): return any(ok(a) for a in re.split(r"\s+OR\s+", e, flags=re.I))
    if re.search(r"\s+AND\s+", e, flags=re.I): return all(ok(a) for a in re.split(r"\s+AND\s+", e, flags=re.I))
    return False
try:
    data = json.load(open(os.environ['LIC_JSON']))
except Exception:
    print("LICENCE CHECK FAILED: the list of installed packages could not be read (is the install complete?)"); sys.exit(1)
bad = []; names = set()
for lic, pkgs in data.items():
    for p in pkgs: names.add(p['name'])
    if ok(lic): continue
    for p in pkgs: bad.append(f"{p['name']}@{','.join(p.get('versions', []))}: {lic}")
if bad:
    print("LICENCE CHECK FAILED (not in allow-list; add to docs/dependencies.md and tooling/check-licences.sh after review):"); [print(" -", b) for b in bad]; sys.exit(1)
# A listing without the apps' own dependencies means the workspace packages were not looked at.
if os.environ.get("FROM_INSTALL") == "1":
    missing = [n for n in ("next", "@nestjs/core", "bullmq") if n not in names]
    if missing:
        print("LICENCE CHECK FAILED: the listing does not cover the workspace packages (missing: " + ", ".join(missing) + ")"); sys.exit(1)
print(f"licence check ok ({len(names)} packages)")
PY
