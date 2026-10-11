"""What the worker does with a job: fill the prompt, let the router find who answers, and report (PRD 7.4).

`process` turns a job the API handed out into the report the API takes back. `drain` takes jobs until none
waits. Nothing here names a model, and nothing here decides who may be asked: that is the router's and the
allow-list's business.
"""

from __future__ import annotations

import base64
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from langchain_core.runnables import Runnable

from . import prompts
from .allowlist import AllowList, Step
from .api import Api, ApiError
from .breaker import CircuitBreaker
from .generated.plan_reading import PlanReading
from .metering import Call
from .models import CallSettings
from .policy import JobContext
from .pool import Pool
from .router import RouterResult, run_task

log = logging.getLogger("designos.ai")


@dataclass(frozen=True)
class ClaimedJob:
    id: str
    tenant_id: str
    task: str
    prompt_version: str
    input: dict[str, Any]
    attempt: int
    context: JobContext

    @classmethod
    def from_api(cls, raw: dict[str, Any]) -> ClaimedJob:
        context = raw["context"]
        given = raw.get("input")
        return cls(
            id=raw["id"],
            tenant_id=raw["tenantId"],
            task=raw["task"],
            prompt_version=raw["promptVersion"],
            input=given if isinstance(given, dict) else {},
            attempt=int(raw.get("attempt", 1)),
            context=JobContext(
                task=raw["task"],
                audience=raw["audience"],
                ai_enabled=bool(context["aiEnabled"]),
                policy=context["aiPolicy"],
                tenant_region=context.get("tenantRegion"),
                actor_country=context.get("actorCountry"),
                consented=bool(context["consented"]),
            ),
        )


@dataclass
class Deps:
    approved: AllowList
    # The chat model of a step, made the way the task calls its models; and whether there is a key for it at all.
    model_for: Callable[[Step, CallSettings], Runnable]
    has_key: Callable[[Step], bool]
    breaker: CircuitBreaker
    prompts_dir: Path | None = None
    # How each task calls its models (config/ai-tasks.json), and the providers' shared allowances.
    calls: dict[str, CallSettings] = field(default_factory=dict)
    pool: Pool | None = None
    # The covered copy of the picture a job is about, from the API. Without it no picture task is run.
    picture: Callable[[ClaimedJob], bytes] | None = None


def _text(job: ClaimedJob, deps: Deps, prompt: prompts.Prompt) -> RouterResult:
    """`text.generate`: the prompt filled with the job's input, answered in plain words."""
    return run_task(
        approved=deps.approved,
        job=job.context,
        prompt=prompt.template,
        inputs=job.input,
        model_for=lambda step: deps.model_for(step, deps.calls.get(job.task, CallSettings())),
        has_key=deps.has_key,
        breaker=deps.breaker,
        pool=deps.pool,
    )


class PictureMissing(Exception):
    """There is no covered picture for the job: it cannot be read, now or later."""


# The prompt that is tried once, with the same model, when the rooms did not come back as asked (PRD 7.7).
FLOORPLAN_REPAIR = "floorplan-repair.v1"


def _floorplan(job: ClaimedJob, deps: Deps, prompt: prompts.Prompt) -> RouterResult:
    """`floorplan.read`: the rooms of a plan, from the covered copy of its picture and from nothing else.

    The picture goes in the message as a base64 block. The answer must be the generated `PlanReading`; when it
    is not, the same model is asked once to correct it, and then the next model is tried.
    """
    if deps.picture is None:
        raise PictureMissing
    try:
        picture = deps.picture(job)
    except ApiError as err:
        if err.status == 404:
            raise PictureMissing from err
        raise
    if not picture:
        raise PictureMissing
    repair = prompts.load(FLOORPLAN_REPAIR, deps.prompts_dir)
    return run_task(
        approved=deps.approved,
        job=job.context,
        prompt=prompts.with_picture(prompt),
        inputs={**job.input, "picture": base64.b64encode(picture).decode("ascii")},
        model_for=lambda step: deps.model_for(step, deps.calls.get(job.task, CallSettings())),
        has_key=deps.has_key,
        breaker=deps.breaker,
        pool=deps.pool,
        schema=PlanReading,
        repair=repair.template,
    )


# What each task does with a job. A task of the allow-list that is not here yet ends on its final path.
TASKS: dict[str, Callable[[ClaimedJob, Deps, prompts.Prompt], RouterResult]] = {
    "text.generate": _text,
    "floorplan.read": _floorplan,
}


def _call(call: Call) -> dict[str, Any]:
    return {
        "provider": call.provider,
        "model": call.model,
        "outcome": call.outcome if call.outcome != "failed" else (call.error_class or "error"),
        "inputTokens": call.input_tokens,
        "outputTokens": call.output_tokens,
        "latencyMs": call.latency_ms,
    }


def _final(job: ClaimedJob, deps: Deps, reason: str, result: RouterResult | None = None) -> dict[str, Any]:
    return {
        "tenantId": job.tenant_id,
        "outcome": "final",
        "finalPath": (result.final if result else None) or deps.approved.finals.get(job.task, "manual"),
        "reason": reason,
        "regionExcluded": bool(result and result.region_excluded),
        "calls": [_call(call) for call in (result.calls if result else [])],
    }


def process(job: ClaimedJob, deps: Deps) -> dict[str, Any]:
    """Runs a job and gives the report for the API. A job that cannot be run ends on its final path with the
    reason; only something unforeseen is raised, and the job is then handed back."""
    run = TASKS.get(job.task)
    if run is None:
        return _final(job, deps, "task_not_built")
    try:
        prompt = prompts.load(job.prompt_version, deps.prompts_dir)
    except prompts.PromptError:
        return _final(job, deps, "prompt_unknown")
    if prompt.task != job.task:
        return _final(job, deps, "prompt_unknown")
    if any(job.input.get(name) is None for name in prompt.variables):
        return _final(job, deps, "input_incomplete")
    try:
        result = run(job, deps, prompt)
    except PictureMissing:
        return _final(job, deps, "picture_missing")
    if result.outcome == "final" or result.step is None:
        return _final(job, deps, result.blocked or "all_failed", result)
    value = result.value
    return {
        "tenantId": job.tenant_id,
        "outcome": result.outcome,
        # What was not said is left out, not sent as "nothing": the other side reads the same schema.
        "result": {"text": value} if isinstance(value, str) else value.model_dump(mode="json", exclude_none=True),
        "provider": result.step.provider,
        "model": result.step.model,
        "regionExcluded": result.region_excluded,
        "calls": [_call(call) for call in result.calls],
    }


def drain(api: Api, deps: Deps) -> int:
    """Takes jobs until none waits, one at a time. Says how many it took."""
    taken = 0
    while (raw := api.claim()) is not None:
        taken += 1
        job = ClaimedJob.from_api(raw)
        try:
            report = process(job, deps)
        except Exception as err:  # noqa: BLE001  (whatever broke, the job is handed back, never lost)
            log.exception("job %s broke (attempt %s)", job.id, job.attempt)
            api.release(job.id, job.tenant_id, type(err).__name__)
            continue
        try:
            recorded = api.finish(job.id, report)
        except ApiError:
            # The job stays "running" at the API, which hands it out again after a while.
            log.exception("job %s: the report was not taken", job.id)
            continue
        log.info("job %s %s: %s%s", job.id, job.task, report["outcome"], "" if recorded else " (already told)")
    return taken
