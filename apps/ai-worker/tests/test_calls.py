import json

import pytest

from designos_ai_worker import allowlist, calls
from designos_ai_worker.models import CallSettings


def test_every_task_s_settings_in_the_repository_are_for_a_task_there_is():
    settings = calls.load()
    approved = allowlist.load()
    assert settings and set(settings) <= set(approved.chains)
    # Reading a plan may think hard and take long; words and checks are quick.
    assert settings["floorplan.read"].reasoning_effort == "high"
    assert settings["text.generate"] == CallSettings(
        timeout_seconds=30.0, max_output_tokens=800, reasoning_effort="low"
    )


def test_what_is_not_said_is_the_usual(tmp_path):
    path = tmp_path / "tasks.json"
    path.write_text(json.dumps({"tasks": {"text.generate": {}}}), encoding="utf-8")
    assert calls.load(path) == {"text.generate": CallSettings()}
    path.write_text("{}", encoding="utf-8")
    assert calls.load(path) == {}


@pytest.mark.parametrize(
    ("entry", "message"),
    [
        ({"timeoutSeconds": 0}, "timeoutSeconds must be between 1 and 600"),
        ({"timeoutSeconds": "long"}, "timeoutSeconds"),
        ({"maxOutputTokens": 0}, "maxOutputTokens must be between 1 and 32000"),
        ({"maxOutputTokens": 12.5}, "maxOutputTokens"),
        ({"reasoningEffort": "extreme"}, "reasoningEffort must be low, medium or high"),
    ],
)
def test_settings_that_cannot_be_right_are_refused(tmp_path, entry, message):
    path = tmp_path / "tasks.json"
    path.write_text(json.dumps({"tasks": {"text.generate": entry}}), encoding="utf-8")
    with pytest.raises(calls.CallSettingsError, match=message):
        calls.load(path)
