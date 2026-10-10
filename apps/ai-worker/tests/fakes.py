"""Stand-in chat models for tests (ADR-0006: scripted outcomes, no network)."""

from __future__ import annotations

from typing import Any

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult


class ProviderError(Exception):
    """An error as a provider's package raises it: it carries the HTTP status."""

    def __init__(self, status_code: int, message: str = "provider error") -> None:
        super().__init__(message)
        self.status_code = status_code


class ScriptedChatModel(BaseChatModel):
    """Answers with the next thing of its script: a text, or an error that is raised. It counts its calls."""

    script: list[Any]
    seen: list[list[BaseMessage]] = []

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def _generate(self, messages: list[BaseMessage], stop=None, run_manager=None, **kwargs: Any) -> ChatResult:
        self.seen.append(messages)
        nxt = self.script.pop(0) if self.script else "{}"
        if isinstance(nxt, BaseException):
            raise nxt
        message = AIMessage(
            content=nxt, usage_metadata={"input_tokens": 11, "output_tokens": 7, "total_tokens": 18}
        )
        return ChatResult(generations=[ChatGeneration(message=message)])


def scripted(*outcomes: Any) -> ScriptedChatModel:
    return ScriptedChatModel(script=list(outcomes), seen=[])
