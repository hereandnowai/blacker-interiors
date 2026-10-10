"""Metering: what every call to a model cost and how it went (ADR-0006, ADR-0012).

A LangChain callback handler, so that it sees every model call wherever in a chain it happens. It keeps the
provider and model (from the call's metadata), the tokens (from `usage_metadata`), how long the call took and
its outcome. No prompt and no answer is kept here, and nothing is sent anywhere: the worker writes these rows
through the API. LangSmith is not involved.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.outputs import LLMResult


@dataclass
class Call:
    provider: str
    model: str
    outcome: str  # ok | failed | invalid_output
    error_class: str | None
    input_tokens: int
    output_tokens: int
    latency_ms: int


def error_class(err: BaseException) -> str:
    """What kind of failure it was, from what the error says of itself; provider packages are never imported."""
    status = getattr(err, "status_code", None)
    if status is None:
        status = getattr(getattr(err, "response", None), "status_code", None)
    name = type(err).__name__.lower()
    if status == 429 or "ratelimit" in name:
        return "rate_limited"
    if "timeout" in name or isinstance(err, TimeoutError):
        return "timeout"
    if isinstance(status, int) and status >= 500:
        return "server"
    if isinstance(status, int) and 400 <= status < 500:
        return "refused"
    if "connect" in name or isinstance(err, ConnectionError):
        return "network"
    return "error"


class UsageRecorder(BaseCallbackHandler):
    def __init__(self) -> None:
        self.calls: list[Call] = []
        self._open: dict[UUID, tuple[float, str, str]] = {}

    def on_chat_model_start(
        self, serialized: dict[str, Any], messages: Any, *, run_id: UUID, metadata: dict | None = None, **_: Any
    ) -> None:
        meta = metadata or {}
        self._open[run_id] = (time.monotonic(), str(meta.get("provider", "")), str(meta.get("model", "")))

    def _close(self, run_id: UUID) -> tuple[int, str, str]:
        started, provider, model = self._open.pop(run_id, (time.monotonic(), "", ""))
        return int((time.monotonic() - started) * 1000), provider, model

    def on_llm_end(self, response: LLMResult, *, run_id: UUID, **_: Any) -> None:
        latency, provider, model = self._close(run_id)
        usage: dict[str, Any] = {}
        for generations in response.generations:
            for generation in generations:
                found = getattr(getattr(generation, "message", None), "usage_metadata", None)
                if found:
                    usage = dict(found)
        self.calls.append(
            Call(
                provider=provider,
                model=model,
                outcome="ok",
                error_class=None,
                input_tokens=int(usage.get("input_tokens", 0) or 0),
                output_tokens=int(usage.get("output_tokens", 0) or 0),
                latency_ms=latency,
            )
        )

    def on_llm_error(self, error: BaseException, *, run_id: UUID, **_: Any) -> None:
        latency, provider, model = self._close(run_id)
        self.calls.append(Call(provider, model, "failed", error_class(error), 0, 0, latency))

    def mark_invalid(self, provider: str, model: str) -> None:
        """The last call to this model answered, but not with what was asked for."""
        for call in reversed(self.calls):
            if call.provider == provider and call.model == model and call.outcome == "ok":
                call.outcome = "invalid_output"
                call.error_class = "invalid_output"
                return
