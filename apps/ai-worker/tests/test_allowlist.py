import json
import os

import pytest

import designos_ai_worker  # noqa: F401  (importing it is what switches tracing off)
from designos_ai_worker import allowlist


def test_langsmith_is_off_whatever_the_environment_said():
    assert os.environ["LANGSMITH_TRACING"] == "false"
    assert os.environ["LANGCHAIN_TRACING_V2"] == "false"
    assert "LANGSMITH_API_KEY" not in os.environ


def test_the_repository_allow_list_is_read_as_it_is():
    approved = allowlist.load()
    raw = json.loads(allowlist.default_path().read_text(encoding="utf-8"))
    assert set(approved.models) == set(raw["providers"])
    for provider, entry in raw["providers"].items():
        assert approved.approved(provider) == tuple(entry["models"])
    # Every chain names approved models only, in the order the file gives them.
    for task, entry in raw["chains"].items():
        for audience in allowlist.AUDIENCES:
            steps = approved.chain(task, audience)
            assert [f"{s.provider}:{s.model}" for s in steps] == entry[audience]
        assert approved.finals[task] == entry["final"]
    # Visitors and clients never reach Google AI Studio (PRD 7.3).
    for task in raw["chains"]:
        for audience in ("visitor", "client"):
            assert all(step.provider == "groq" for step in approved.chain(task, audience))


def write(tmp_path, body):
    path = tmp_path / "allow.json"
    path.write_text(json.dumps(body), encoding="utf-8")
    return path


def test_what_the_file_does_not_name_cannot_be_asked_for(tmp_path):
    path = write(
        tmp_path,
        {
            "providers": {"groq": {"models": ["m-one"]}},
            "chains": {
                "text.generate": {"staff": ["groq:m-one"], "visitor": [], "client": [], "final": "feature_hidden"}
            },
        },
    )
    approved = allowlist.load(path)
    assert approved.chain("text.generate", "staff") == (allowlist.Step("groq", "m-one"),)
    assert approved.chain("text.generate", "visitor") == ()
    with pytest.raises(allowlist.NotApproved):
        approved.approved("google-ai-studio")
    with pytest.raises(allowlist.NotApproved):
        approved.chain("floorplan.read", "staff")
    with pytest.raises(allowlist.NotApproved):
        approved.chain("text.generate", "everyone")


def test_a_chain_that_names_an_unapproved_model_or_a_strange_provider_is_refused(tmp_path):
    chain = {"staff": ["groq:m-two"], "visitor": [], "client": [], "final": "manual"}
    with pytest.raises(allowlist.NotApproved):
        allowlist.load(write(tmp_path, {"providers": {"groq": {"models": ["m-one"]}}, "chains": {"t": chain}}))
    with pytest.raises(allowlist.NotApproved):
        allowlist.load(write(tmp_path, {"providers": {"elsewhere": {"models": ["m"]}}, "chains": {}}))
    # A file without chains is read; a task then has the manual path as its end.
    bare = allowlist.load(write(tmp_path, {"providers": {"groq": {"models": ["m-one"]}}}))
    assert bare.chains == {} and bare.finals == {}
