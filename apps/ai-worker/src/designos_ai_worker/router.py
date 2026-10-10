"""The router: one task, the models a job may use, in the approved order (ADR-0006, ADR-0012).

Each step is a LangChain runnable (prompt, model, parser); the steps are joined with `.with_fallbacks()`, so a
model that fails, times out, is rate-limited or answers with something else than was asked for hands over to the
next. A model whose breaker is open is left out. When nothing is left, or everything failed, the answer is the
task's final path from the allow-list (manual, feature hidden, held for staff): never an error to the person.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, TypeVar

from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import Runnable, RunnableConfig, RunnableLambda
from pydantic import BaseModel

from .allowlist import AllowList, Step
from .breaker import CircuitBreaker
from .metering import Call, UsageRecorder
from .parsing import InvalidOutput, parse_as, text_of
from .policy import JobContext, select
from .pool import Pool

T = TypeVar("T", bound=BaseModel)


@dataclass
class RouterResult[T: BaseModel]:
    # ok: the first model that could be asked answered. fallback: a later one did. repaired: after one repair
    # pass. final: nobody answered, and `final` says what the person is offered instead.
    outcome: str
    value: T | str | None = None
    step: Step | None = None
    final: str | None = None
    blocked: str | None = None
    region_excluded: bool = False
    calls: list[Call] = field(default_factory=list)


class HeldBack(Exception):
    """A step that was not called because the provider's shared allowance has no room for it now."""


def breaker_key(step: Step) -> str:
    return f"{step.provider}:{step.model}"


def run_task[T: BaseModel](
    *,
    approved: AllowList,
    job: JobContext,
    prompt: ChatPromptTemplate,
    inputs: dict[str, Any],
    model_for: Callable[[Step], Runnable],
    breaker: CircuitBreaker,
    schema: type[T] | None = None,
    repair: ChatPromptTemplate | None = None,
    has_key: Callable[[Step], bool] | None = None,
    pool: Pool | None = None,
) -> RouterResult[T]:
    """Runs a task for a job. `schema` is what the answer must be; without one the answer is plain text.

    `repair`, when given, is tried once with the same model after an answer that is not what was asked for: it
    is handed the answer and what was wrong with it. `has_key` says whether a step can be called at all: a
    provider this installation has no key for is left out, as if it were not in the chain. `pool` is asked just
    before every call whether the provider's shared allowance has room for it; a step it holds back is passed
    over, and a model the provider rate-limited is reported to it.
    """
    selection = select(approved, job)
    final = approved.finals.get(job.task, "manual")
    if not selection.steps:
        return RouterResult(
            "final", final=final, blocked=selection.blocked, region_excluded=selection.region_excluded
        )
    keyed = [step for step in selection.steps if has_key is None or has_key(step)]
    if not keyed:
        return RouterResult("final", final=final, blocked="no_key", region_excluded=selection.region_excluded)
    steps = [step for step in keyed if breaker.allows(breaker_key(step))]
    if not steps:
        return RouterResult(
            "final", final=final, blocked="breaker_open", region_excluded=selection.region_excluded
        )

    recorder = UsageRecorder()
    answered: dict[str, Any] = {}
    held: list[str] = []
    broken: list[Exception] = []

    def runnable_for(step: Step) -> Runnable:
        model = model_for(step).with_config(metadata={"provider": step.provider, "model": step.model})

        def run(values: dict[str, Any], config: RunnableConfig) -> Any:
            if broken:
                raise broken[0]
            if pool is not None:
                try:
                    why = pool.enter(step)
                except Exception as err:  # noqa: BLE001  (kept, and raised again once the chain has unwound)
                    broken.append(err)
                    raise
                if why:
                    held.append(why)
                    raise HeldBack(why)
            message = (prompt | model).invoke(values, config)
            repaired = False
            if schema is None:
                value: Any = text_of(message)
            else:
                try:
                    value = parse_as(schema, message)
                except InvalidOutput as first:
                    recorder.mark_invalid(step.provider, step.model)
                    if repair is None:
                        raise
                    again = (repair | model).invoke(
                        {**values, "output": text_of(message), "errors": str(first)}, config
                    )
                    try:
                        value = parse_as(schema, again)
                    except InvalidOutput:
                        recorder.mark_invalid(step.provider, step.model)
                        raise
                    repaired = True
            answered.update(step=step, repaired=repaired)
            return value

        return RunnableLambda(run)

    first, *rest = [runnable_for(step) for step in steps]
    chain = first.with_fallbacks(rest) if rest else first
    try:
        value = chain.invoke(inputs, {"callbacks": [recorder]})
    except Exception:  # noqa: BLE001  (whatever the last model raised, the person gets the final path)
        value = None
    if broken:
        # The allowance could not be asked about (the API was away): not a reason to send the person to the manual
        # path. The job is handed back and tried again.
        raise broken[0]
    for call in recorder.calls:
        if pool is not None and call.error_class == "rate_limited":
            pool.rate_limited(Step(call.provider, call.model))
    for call in recorder.calls:
        key = f"{call.provider}:{call.model}"
        if call.outcome == "ok":
            breaker.succeeded(key)
        elif call.error_class != "refused":
            # A request the provider refuses as malformed is our fault, not a sign that the provider is down.
            breaker.failed(key)
    if "step" not in answered:
        return RouterResult(
            "final",
            final=final,
            # Nobody was called at all: say what held the calls back rather than "all failed".
            blocked=held[-1] if held and not recorder.calls else "all_failed",
            region_excluded=selection.region_excluded,
            calls=recorder.calls,
        )
    step = answered["step"]
    outcome = "repaired" if answered["repaired"] else "ok" if step == steps[0] else "fallback"
    return RouterResult(
        outcome, value=value, step=step, region_excluded=selection.region_excluded, calls=recorder.calls
    )
