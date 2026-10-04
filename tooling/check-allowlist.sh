#!/usr/bin/env bash
# Rule 3: config/ai-models.allowlist.json must validate and must equal the JSON block of the LAST entry in docs/model-changes.md.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
python3 - <<'PY'
import json, re, sys, pathlib
allow = json.load(open("config/ai-models.allowlist.json"))
schema = json.load(open("config/ai-models.allowlist.schema.json"))
errors = []
# minimal structural validation without external deps
for prov in ("groq", "google-ai-studio"):
    models = allow.get("providers", {}).get(prov, {}).get("models")
    if not models: errors.append(f"providers.{prov}.models missing or empty")
for m in allow["providers"]["google-ai-studio"]["models"]:
    if not re.match(r"^gemma-4-[a-z0-9-]+$", m): errors.append(f"Rule 2: google-ai-studio model '{m}' is not a Gemma 4 id")
for m in allow["providers"]["groq"]["models"]:
    if not re.match(r"^(openai|qwen)/[a-z0-9.-]+$", m): errors.append(f"groq model '{m}' has unexpected form")
allowed_refs = {f"{p}:{m}" for p, v in allow["providers"].items() for m in v["models"]}
for task, chain in allow.get("chains", {}).items():
    for aud in ("staff", "visitor", "client"):
        for step in chain.get(aud, []):
            if step not in allowed_refs: errors.append(f"chain {task}.{aud} references non-allow-listed '{step}'")
            if aud in ("visitor", "client") and not step.startswith("groq:"): errors.append(f"audience rule: {task}.{aud} step '{step}' must be groq")
# compare with last entry of docs/model-changes.md
log = pathlib.Path("docs/model-changes.md").read_text()
blocks = re.findall(r"```json\n(.*?)\n```", log, re.S)
if not blocks: errors.append("docs/model-changes.md has no JSON block")
else:
    last = json.loads(blocks[-1])
    if last.get("providers") != allow["providers"]:
        errors.append("allow-list providers differ from the last entry in docs/model-changes.md (Rule 3: log the approval first)")
if errors:
    print("ALLOW-LIST CHECK FAILED"); [print(" -", e) for e in errors]; sys.exit(1)
print("allow-list check ok:", sorted(allowed_refs))
PY
