import pytest
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_groq import ChatGroq

from designos_ai_worker import allowlist
from designos_ai_worker.allowlist import NotApproved, Step
from designos_ai_worker.models import CallSettings, build_chat_model

APPROVED = allowlist.load()
KEYS = {"groq": "test-key-" * 4, "google-ai-studio": "test-key-" * 4}


def test_each_provider_gets_its_own_langchain_class_with_its_own_retries_off():
    groq_step = APPROVED.chain("text.generate", "staff")[0]
    groq = build_chat_model(
        APPROVED,
        groq_step,
        keys=KEYS,
        settings=CallSettings(timeout_seconds=30, max_output_tokens=900, reasoning_effort="low"),
    )
    assert isinstance(groq, ChatGroq)
    assert (groq.model_name, groq.max_retries, groq.max_tokens, groq.reasoning_effort) == (
        groq_step.model,
        0,
        900,
        "low",
    )
    assert groq.request_timeout == 30
    google_step = next(s for s in APPROVED.chain("text.generate", "staff") if s.provider == "google-ai-studio")
    google = build_chat_model(APPROVED, google_step, keys=KEYS)
    assert isinstance(google, ChatGoogleGenerativeAI)
    assert (
        google.model.endswith(google_step.model) and google.max_retries == 0 and google.max_output_tokens == 2000
    )


def test_a_model_that_is_not_approved_or_has_no_key_is_not_made():
    with pytest.raises(NotApproved):
        build_chat_model(APPROVED, Step("groq", "some-other-model"), keys=KEYS)
    with pytest.raises(NotApproved):
        build_chat_model(APPROVED, Step("elsewhere", "m"), keys=KEYS)
    with pytest.raises(NotApproved):
        build_chat_model(APPROVED, APPROVED.chain("text.generate", "staff")[0], keys={})
