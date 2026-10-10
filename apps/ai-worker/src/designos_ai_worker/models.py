"""The only place where a provider's chat class is made (ADR-0012): `ChatGroq` and `ChatGoogleGenerativeAI`.

A model is named by a step of the allow-list and by nothing else. The provider's own retries are switched off:
falling back, and the one allowed wait on a rate limit, are the router's business.
"""

from __future__ import annotations

from dataclasses import dataclass

from langchain_core.language_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_groq import ChatGroq

from .allowlist import AllowList, NotApproved, Step


@dataclass(frozen=True)
class CallSettings:
    """How a task calls its models: from configuration, never from code that names a model."""

    timeout_seconds: float = 60.0
    max_output_tokens: int = 2000
    # Both approved Groq models take low, medium and high (docs/evals/spikes.md); None leaves it to the model.
    reasoning_effort: str | None = None


def build_chat_model(
    approved: AllowList, step: Step, *, keys: dict[str, str], settings: CallSettings | None = None
) -> BaseChatModel:
    """The chat model of a step. `keys` holds the key of each provider (the platform's, or a workspace's own)."""
    if step.model not in approved.approved(step.provider):
        raise NotApproved(f"{step.provider}:{step.model} is not an approved model")
    key = keys.get(step.provider)
    if not key:
        raise NotApproved(f"there is no key for {step.provider}")
    how = settings or CallSettings()
    if step.provider == "groq":
        return ChatGroq(
            model=step.model,
            api_key=key,
            timeout=how.timeout_seconds,
            max_tokens=how.max_output_tokens,
            max_retries=0,
            reasoning_effort=how.reasoning_effort,
        )
    return ChatGoogleGenerativeAI(
        model=step.model,
        google_api_key=key,
        timeout=how.timeout_seconds,
        max_output_tokens=how.max_output_tokens,
        max_retries=0,
    )
