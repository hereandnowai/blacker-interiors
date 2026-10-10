"""How each task calls its models, from `config/ai-tasks.json`: time allowed, length of the answer, and how hard
the model thinks. From configuration, never from code, and never naming a model."""

from __future__ import annotations

import json
from pathlib import Path

from .models import CallSettings

EFFORTS = (None, "low", "medium", "high")


class CallSettingsError(ValueError):
    """A task's call settings that cannot be right."""


def default_path() -> Path:
    return Path(__file__).resolve().parents[4] / "config" / "ai-tasks.json"


def load(path: Path | None = None) -> dict[str, CallSettings]:
    raw = json.loads((path or default_path()).read_text(encoding="utf-8"))
    settings: dict[str, CallSettings] = {}
    for task, entry in raw.get("tasks", {}).items():
        timeout = entry.get("timeoutSeconds", 60)
        tokens = entry.get("maxOutputTokens", 2000)
        effort = entry.get("reasoningEffort")
        if not isinstance(timeout, int | float) or not 1 <= timeout <= 600:
            raise CallSettingsError(f"{task}: timeoutSeconds must be between 1 and 600")
        if not isinstance(tokens, int) or not 1 <= tokens <= 32_000:
            raise CallSettingsError(f"{task}: maxOutputTokens must be between 1 and 32000")
        if effort not in EFFORTS:
            raise CallSettingsError(f"{task}: reasoningEffort must be low, medium or high")
        settings[task] = CallSettings(
            timeout_seconds=float(timeout), max_output_tokens=tokens, reasoning_effort=effort
        )
    return settings
