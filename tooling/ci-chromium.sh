#!/usr/bin/env bash
# Puts the browser the worker prints PDFs with (Playwright's Chrome Headless Shell, ADR-0003) where Playwright looks
# for it, for the self-hosted runner on Node A. Playwright's own downloader tries IPv6 first, and that machine's
# IPv6 route to the download hosts hangs; so the file is fetched here over IPv4, from the address Playwright itself
# names (`install --dry-run`), and unpacked into the folder it names. Nothing happens when it is there already.
#
# Usage (from the repository root): bash tooling/ci-chromium.sh
set -euo pipefail
plan=$(pnpm --filter @designos/worker exec playwright-core install --dry-run --only-shell chromium 2>/dev/null)
# The first block of the plan is the headless shell itself.
where=$(awk '/Install location:/ {print $3; exit}' <<<"$plan")
url=$(awk '/Download url:/ {print $3; exit}' <<<"$plan")
[ -n "$where" ] && [ -n "$url" ] || { echo "ci-chromium: Playwright named no browser to install" >&2; exit 1; }
if [ -f "$where/INSTALLATION_COMPLETE" ]; then
  echo "ci-chromium: already at $where" >&2
  exit 0
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "ci-chromium: fetching $url" >&2
curl -4 -fsSL --retry 3 -o "$tmp/browser.zip" "$url"
rm -rf "$where" && mkdir -p "$where"
python3 - "$tmp/browser.zip" "$where" <<'PY'
import os, stat, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    for info in z.infolist():
        path = z.extract(info, sys.argv[2])
        mode = info.external_attr >> 16
        if mode and not info.is_dir():
            os.chmod(path, stat.S_IMODE(mode))
PY
touch "$where/INSTALLATION_COMPLETE"
echo "ci-chromium: installed at $where" >&2
