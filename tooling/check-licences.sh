#!/usr/bin/env bash
# Zero-cost rule: every installed npm package must carry an allow-listed SPDX licence. Unknown or non-commercial licences fail.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[ -f pnpm-lock.yaml ] || { echo "no lockfile yet; skipping"; exit 0; }
tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
pnpm licenses list --json --long >"$tmp" 2>/dev/null || true
LIC_JSON="$tmp" python3 - <<'PY'
import json, sys, re, os
allowed = {"MIT","ISC","BSD-2-Clause","BSD-3-Clause","Apache-2.0","0BSD","Unlicense","CC0-1.0","MPL-2.0","Python-2.0","BlueOak-1.0.0","CC-BY-4.0","CC-BY-3.0","Zlib","WTFPL","MIT-0","Artistic-2.0","PostgreSQL","OFL-1.1","(MIT OR Apache-2.0)","(MIT OR CC0-1.0)","(BSD-2-Clause OR MIT OR Apache-2.0)","(MIT AND Zlib)","(MIT AND BSD-3-Clause)","(Apache-2.0 OR MPL-1.1)","(WTFPL OR MIT)","(MIT OR GPL-3.0-or-later)","(AFL-2.1 OR BSD-3-Clause)","(BSD-3-Clause OR GPL-2.0)","LGPL-3.0-or-later","(MPL-2.0 OR Apache-2.0)","Apache-2.0 AND MIT","(Apache-2.0 AND MIT)","(MIT OR Apache-2.0 OR BSD-2-Clause)"}
data = json.load(open(os.environ['LIC_JSON'])); bad = []
for lic, pkgs in data.items():
    l = lic.strip()
    if l in allowed: continue
    # accept OR-expressions where any alternative is allowed
    alts = [a.strip(" ()") for a in re.split(r"\s+OR\s+", l.strip("()"))] if " OR " in l else []
    if alts and any(a in allowed for a in alts): continue
    for p in pkgs: bad.append(f"{p['name']}@{','.join(p.get('versions', []))}: {lic}")
if bad:
    print("LICENCE CHECK FAILED (not in allow-list; add to docs/dependencies.md and tooling/check-licences.sh after review):"); [print(" -", b) for b in bad]; sys.exit(1)
print(f"licence check ok ({sum(len(v) for v in data.values())} packages)")
PY
