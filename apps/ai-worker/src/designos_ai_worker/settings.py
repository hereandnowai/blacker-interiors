"""The worker's settings, from the environment.

A provider's key is held here and nowhere else, and is never logged.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit


class SettingsError(ValueError):
    """Settings that are missing or wrong; the message names them, never their values."""


@dataclass(frozen=True)
class Settings:
    # Where the API is inside the network, and the host name it takes as the platform's own.
    api_url: str
    platform_host: str
    # What lets the worker into the API's `/internal/ai` (the API has the same text).
    worker_token: str = field(repr=False)
    valkey_url: str = field(repr=False)
    # The platform's own key for each provider that has one. A provider without a key is never called.
    keys: dict[str, str] = field(repr=False)
    allowlist_path: Path | None
    prompts_dir: Path | None
    # How often the worker looks for waiting jobs when nothing woke it.
    poll_seconds: float
    # How many calls a minute each provider takes from the platform's one account there.
    per_minute: dict[str, int]
    tasks_path: Path | None = None
    queue: str = "ai"


def _host(url: str, name: str) -> str:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise SettingsError(f"{name} must be an http or https address")
    return parts.netloc


def load(env: Mapping[str, str]) -> Settings:
    def value(name: str) -> str:
        return (env.get(name) or "").strip()

    missing = [
        name for name in ("API_INTERNAL_URL", "PUBLIC_URL", "AI_WORKER_TOKEN", "VALKEY_URL") if not value(name)
    ]
    if missing:
        raise SettingsError("missing settings: " + ", ".join(missing))
    if len(value("AI_WORKER_TOKEN")) < 32:
        raise SettingsError("AI_WORKER_TOKEN must be at least 32 characters")
    _host(value("API_INTERNAL_URL"), "API_INTERNAL_URL")
    keys = {
        provider: value(name)
        for provider, name in (("groq", "GROQ_API_KEY"), ("google-ai-studio", "GOOGLE_API_KEY"))
        if value(name)
    }
    per_minute: dict[str, int] = {}
    for provider, name, default in (
        ("groq", "AI_GROQ_MINUTE_CALLS", "20"),
        ("google-ai-studio", "AI_GOOGLE_MINUTE_CALLS", "10"),
    ):
        try:
            per_minute[provider] = int(value(name) or default)
        except ValueError as err:
            raise SettingsError(f"{name} must be a whole number") from err
        if not 0 <= per_minute[provider] <= 10_000:
            raise SettingsError(f"{name} must be between 0 and 10000")
    try:
        poll = float(value("AI_POLL_SECONDS") or "30")
    except ValueError as err:
        raise SettingsError("AI_POLL_SECONDS must be a number") from err
    if not 1 <= poll <= 3600:
        raise SettingsError("AI_POLL_SECONDS must be between 1 and 3600")
    return Settings(
        api_url=value("API_INTERNAL_URL").rstrip("/"),
        # The API finds the platform by the host name people use, as the web app tells it on every call.
        platform_host=_host(value("PUBLIC_URL"), "PUBLIC_URL"),
        worker_token=value("AI_WORKER_TOKEN"),
        valkey_url=value("VALKEY_URL"),
        keys=keys,
        allowlist_path=Path(value("AI_ALLOWLIST_PATH")) if value("AI_ALLOWLIST_PATH") else None,
        prompts_dir=Path(value("AI_PROMPTS_DIR")) if value("AI_PROMPTS_DIR") else None,
        poll_seconds=poll,
        per_minute=per_minute,
        tasks_path=Path(value("AI_TASKS_PATH")) if value("AI_TASKS_PATH") else None,
    )
