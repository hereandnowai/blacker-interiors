#!/usr/bin/env bash
# Rule 2 and 3: any model-ID-shaped token in the repo must be in config/ai-models.allowlist.json.
# Exempt: the approval log (history) and model proposals. A line may carry "allowlist-exempt" with a reason.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
python3 - <<'PY'
import json, re, subprocess, sys
allow = json.load(open("config/ai-models.allowlist.json"))
allowed = {m for v in allow["providers"].values() for m in v["models"]}
pat = re.compile(r"(?<![\w/@])(?:gemma-\d+-[\w.-]*\w|gemini-[\w.-]*\w|imagen-[\w.-]*\w|veo-[\w.-]*\w|(?:openai|qwen|meta-llama|mistralai|deepseek|moonshotai)/[\w.-]*\w|llama-\d[\w.-]*\w|gpt-\d[\w.-]*\w|claude-[\w.-]*\w|mixtral-[\w.-]*\w)", re.I)
exempt_files = ("docs/model-changes.md", "docs/model-proposals/", "tooling/fixtures/")
files = subprocess.run(["git", "ls-files"], capture_output=True, text=True).stdout.split()
bad = []
for f in files:
    if f.startswith(exempt_files) or f.endswith((".png", ".jpg", ".jpeg", ".pdf", ".xlsx", ".lock")):
        continue
    try: text = open(f, encoding="utf-8").read()
    except (UnicodeDecodeError, IsADirectoryError, FileNotFoundError): continue
    for n, line in enumerate(text.splitlines(), 1):
        if "allowlist-exempt" in line: continue
        for m in pat.finditer(line):
            tok = m.group(0).rstrip(".,;:)")
            if tok.lower() not in {a.lower() for a in allowed}:
                bad.append(f"{f}:{n}: '{tok}'")
if bad:
    print("MODEL-ID SCAN FAILED: ids outside the allow-list"); [print(" -", b) for b in bad]; sys.exit(1)
print(f"model-id scan ok ({len(files)} files)")
PY
