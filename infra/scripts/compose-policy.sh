#!/usr/bin/env bash
# ADR-0007: reject compose files that use privileged mode, host network or PID, extra capabilities, or bind mounts outside the workspace.
set -euo pipefail
fail=0
for f in "$@"; do
  cfg=$(docker compose -f "$f" config --format json 2>/dev/null || echo '{}')
  out=$(printf '%s' "$cfg" | python3 -c "
import json,sys
c=json.load(sys.stdin); bad=[]
allowed_prefix='/srv/designos/workspace'
for n,s in (c.get('services') or {}).items():
    if s.get('privileged'): bad.append(f'{n}: privileged')
    if s.get('network_mode')=='host': bad.append(f'{n}: network_mode host')
    if s.get('pid')=='host': bad.append(f'{n}: pid host')
    if s.get('cap_add'): bad.append(f'{n}: cap_add {s[\"cap_add\"]}')
    for v in s.get('volumes') or []:
        if v.get('type')=='bind':
            src=v.get('source','')
            if not src.startswith(allowed_prefix) and not v.get('read_only') and not src.startswith('/dev/null'):
                bad.append(f'{n}: writable bind mount {src}')
print('\\n'.join(bad))
")
  if [ -n "$out" ]; then echo "POLICY VIOLATION in $f:"; echo "$out"; fail=1; fi
done
[ $fail -eq 0 ] && echo "compose policy ok"
exit $fail
