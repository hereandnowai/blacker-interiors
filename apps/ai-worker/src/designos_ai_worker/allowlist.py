"""The approved models, read from `config/ai-models.allowlist.json`: the single source of truth (Rule 3).

No model ID is written in this package. A model that is not in the file cannot be named here, and the file is
changed only with the owner's written approval, recorded in `docs/model-changes.md`.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

PROVIDERS = ("groq", "google-ai-studio")
AUDIENCES = ("staff", "visitor", "client")


class NotApproved(ValueError):
    """A model, a provider or a task that the allow-list does not name."""


@dataclass(frozen=True)
class Step:
    """One step of a task's chain: a provider and one of its approved models."""

    provider: str
    model: str


@dataclass(frozen=True)
class AllowList:
    models: dict[str, tuple[str, ...]]
    chains: dict[str, dict[str, tuple[Step, ...]]]
    finals: dict[str, str]

    def approved(self, provider: str) -> tuple[str, ...]:
        if provider not in self.models:
            raise NotApproved(f"{provider} is not an approved provider")
        return self.models[provider]

    def chain(self, task: str, audience: str) -> tuple[Step, ...]:
        """The steps of a task for an audience, in the approved order. Never re-ordered here."""
        if task not in self.chains:
            raise NotApproved(f"{task} is not a task of the allow-list")
        if audience not in self.chains[task]:
            raise NotApproved(f"{task} has no chain for {audience}")
        return self.chains[task][audience]


def default_path() -> Path:
    """The allow-list of the repository this package lies in."""
    return Path(__file__).resolve().parents[4] / "config" / "ai-models.allowlist.json"


def load(path: Path | None = None) -> AllowList:
    raw = json.loads((path or default_path()).read_text(encoding="utf-8"))
    models = {name: tuple(entry["models"]) for name, entry in raw["providers"].items()}
    for provider in models:
        if provider not in PROVIDERS:
            raise NotApproved(f"{provider} is not a provider this worker may call")
    chains: dict[str, dict[str, tuple[Step, ...]]] = {}
    finals: dict[str, str] = {}
    for task, entry in raw.get("chains", {}).items():
        chains[task] = {}
        finals[task] = entry.get("final", "manual")
        for audience in AUDIENCES:
            steps = []
            for named in entry.get(audience, []):
                provider, _, model = named.partition(":")
                if model not in models.get(provider, ()):
                    raise NotApproved(f"{task}/{audience} names {named}, which is not an approved model")
                steps.append(Step(provider, model))
            chains[task][audience] = tuple(steps)
    return AllowList(models=models, chains=chains, finals=finals)
