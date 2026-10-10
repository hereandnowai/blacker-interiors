from pathlib import Path

import pytest

from designos_ai_worker.settings import SettingsError, load

BASE = {
    "API_INTERNAL_URL": "http://backend:3001/",
    "PUBLIC_URL": "https://designos.example.test",
    "AI_WORKER_TOKEN": "t" * 40,
    "VALKEY_URL": "redis://valkey:6379",
}


def test_reads_what_the_worker_needs():
    settings = load({**BASE, "GROQ_API_KEY": " made-up-key ", "GOOGLE_API_KEY": ""})
    assert settings.api_url == "http://backend:3001"
    assert settings.platform_host == "designos.example.test"
    # A provider without a key is not in the list at all, so it is never called.
    assert settings.keys == {"groq": "made-up-key"}
    assert settings.poll_seconds == 30
    assert settings.queue == "ai"
    assert settings.allowlist_path is None and settings.prompts_dir is None
    assert settings.tasks_path is None
    assert settings.per_minute == {"groq": 20, "google-ai-studio": 10}


def test_never_shows_a_secret_when_printed():
    settings = load({**BASE, "GROQ_API_KEY": "made-up-key"})
    shown = repr(settings)
    assert "made-up-key" not in shown and "t" * 40 not in shown and "valkey:6379" not in shown


def test_takes_other_places_for_the_files_and_another_pace():
    settings = load(
        {
            **BASE,
            "AI_ALLOWLIST_PATH": "/x/allow.json",
            "AI_PROMPTS_DIR": "/x/prompts",
            "AI_TASKS_PATH": "/x/tasks.json",
            "AI_POLL_SECONDS": "5",
            "AI_GROQ_MINUTE_CALLS": "3",
            "AI_GOOGLE_MINUTE_CALLS": "0",
        }
    )
    assert settings.tasks_path == Path("/x/tasks.json")
    assert settings.per_minute == {"groq": 3, "google-ai-studio": 0}
    assert settings.allowlist_path == Path("/x/allow.json")
    assert settings.prompts_dir == Path("/x/prompts")
    assert settings.poll_seconds == 5


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"AI_WORKER_TOKEN": ""}, "missing settings: AI_WORKER_TOKEN"),
        ({"API_INTERNAL_URL": "", "VALKEY_URL": " "}, "missing settings: API_INTERNAL_URL, VALKEY_URL"),
        ({"AI_WORKER_TOKEN": "short"}, "at least 32 characters"),
        ({"API_INTERNAL_URL": "backend:3001"}, "API_INTERNAL_URL must be an http or https address"),
        ({"PUBLIC_URL": "designos.example.test"}, "PUBLIC_URL must be an http or https address"),
        ({"AI_POLL_SECONDS": "often"}, "must be a number"),
        ({"AI_POLL_SECONDS": "0"}, "between 1 and 3600"),
        ({"AI_GROQ_MINUTE_CALLS": "many"}, "AI_GROQ_MINUTE_CALLS must be a whole number"),
        ({"AI_GOOGLE_MINUTE_CALLS": "-1"}, "AI_GOOGLE_MINUTE_CALLS must be between 0 and 10000"),
    ],
)
def test_names_what_is_missing_or_wrong_and_never_a_value(change, message):
    with pytest.raises(SettingsError, match=message) as raised:
        load({**BASE, **change})
    assert "t" * 40 not in str(raised.value)
