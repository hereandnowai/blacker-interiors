"""One real job through the router, by hand: a made-up text task and a made-up structured task, Groq only.

    GROQ_API_KEY=... uv run python spikes/router_smoke.py

Nothing of a client's is sent. The models are the approved ones of the allow-list; the key is never printed.
"""

from __future__ import annotations

import json
import os
import sys

from langchain_core.prompts import ChatPromptTemplate
from pydantic import BaseModel

from designos_ai_worker import allowlist
from designos_ai_worker.breaker import CircuitBreaker
from designos_ai_worker.models import CallSettings, build_chat_model
from designos_ai_worker.policy import JobContext
from designos_ai_worker.router import run_task


class Rooms(BaseModel):
    rooms: list[str]


def main() -> None:
    key = os.environ.get("GROQ_API_KEY")
    if not key:
        sys.exit("GROQ_API_KEY is not set")
    approved = allowlist.load()
    settings = CallSettings(timeout_seconds=30, max_output_tokens=600, reasoning_effort="low")
    breaker = CircuitBreaker()

    def model_for(step):
        return build_chat_model(approved, step, keys={"groq": key}, settings=settings)

    job = JobContext(
        task="text.generate",
        audience="staff",
        ai_enabled=True,
        policy="groq_only",
        tenant_region="IN",
        actor_country="IN",
        consented=True,
    )
    out = {}
    text = run_task(
        approved=approved,
        job=job,
        prompt=ChatPromptTemplate.from_template("Write one short sentence about {what}."),
        inputs={"what": "a bedroom with a walnut wardrobe"},
        model_for=model_for,
        breaker=breaker,
    )
    out["text.generate"] = {"outcome": text.outcome, "value": text.value, "model": text.step and text.step.model}
    rooms = run_task(
        approved=approved,
        job=JobContext(**{**job.__dict__, "task": "floorplan.read"}),
        prompt=ChatPromptTemplate.from_template(
            'A flat has these rooms: {text}. Answer with one fenced json block holding {{"rooms": [names]}}.'
        ),
        inputs={"text": "a bedroom, a kitchen and a balcony"},
        model_for=model_for,
        breaker=breaker,
        schema=Rooms,
    )
    out["structured"] = {
        "outcome": rooms.outcome,
        "value": rooms.value and rooms.value.model_dump(),
        "model": rooms.step and rooms.step.model,
    }
    out["calls"] = [
        [c.provider, c.outcome, c.input_tokens, c.output_tokens, c.latency_ms] for c in text.calls + rooms.calls
    ]
    print(json.dumps(out, indent=1))


main()
