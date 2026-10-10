"""Proves that an installation can start: `python -m designos_ai_worker.selftest`. It calls no model.

It reads the allow-list and every prompt from where this installation has them, and makes the chat model of
every approved step with a made-up key, which shows that the pinned LangChain packages take the settings the
worker uses. Run in the image by `infra/scripts/images-smoke.sh`.
"""

from __future__ import annotations

from pathlib import Path

from . import allowlist, calls, prompts
from .models import build_chat_model


def check(
    allowlist_path: Path | None = None, prompts_dir: Path | None = None, tasks_path: Path | None = None
) -> str:
    approved = allowlist.load(allowlist_path)
    keys = dict.fromkeys(approved.models, "not-a-key-" * 4)
    steps = {step for chains in approved.chains.values() for chain in chains.values() for step in chain}
    for step in steps:
        build_chat_model(approved, step, keys=keys)
    for task in calls.load(tasks_path):
        if task not in approved.chains:
            raise SystemExit(f"ai worker selftest failed: call settings for {task}, which is no task")
    names = sorted(p.name for p in (prompts_dir or prompts.default_dir()).iterdir() if prompts.NAME.match(p.name))
    if not names:
        raise SystemExit("ai worker selftest failed: no prompt files")
    for name in names:
        prompt = prompts.load(name, prompts_dir)
        if prompt.task not in approved.chains:
            raise SystemExit(f"ai worker selftest failed: {name} is for a task the allow-list does not have")
    return f"ai worker selftest ok: {len(steps)} approved steps, {len(names)} prompts"


if __name__ == "__main__":  # pragma: no cover
    import os

    print(
        check(
            Path(os.environ["AI_ALLOWLIST_PATH"]) if os.environ.get("AI_ALLOWLIST_PATH") else None,
            Path(os.environ["AI_PROMPTS_DIR"]) if os.environ.get("AI_PROMPTS_DIR") else None,
            Path(os.environ["AI_TASKS_PATH"]) if os.environ.get("AI_TASKS_PATH") else None,
        )
    )
