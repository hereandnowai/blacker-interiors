"""Starts the worker: `python -m designos_ai_worker.main` (ADR-0012).

It takes the `ai` queue from Valkey with the BullMQ Python client, asks the API for jobs, runs them through
LangChain and reports back. Wiring only; what it wires is tested piece by piece.
"""

from __future__ import annotations

import asyncio
import logging
import os
import signal

from bullmq import Worker

from . import allowlist, calls
from .api import Api
from .breaker import CircuitBreaker
from .loop import Waker
from .models import build_chat_model
from .pool import Pool
from .settings import Settings, SettingsError, load
from .worker import Deps, drain

log = logging.getLogger("designos.ai")


def wire(settings: Settings) -> tuple[Api, Deps]:
    approved = allowlist.load(settings.allowlist_path)
    api = Api(settings.api_url, host=settings.platform_host, token=settings.worker_token)
    deps = Deps(
        approved=approved,
        model_for=lambda step, how: build_chat_model(approved, step, keys=settings.keys, settings=how),
        has_key=lambda step: bool(settings.keys.get(step.provider)),
        breaker=CircuitBreaker(),
        prompts_dir=settings.prompts_dir,
        calls=calls.load(settings.tasks_path),
        pool=Pool(per_minute=settings.per_minute, take_daily=api.take),
        picture=lambda job: api.picture(job.id, job.tenant_id),
    )
    return api, deps


async def serve(settings: Settings) -> None:  # pragma: no cover  (a process's life; rehearsed, not unit-tested)
    api, deps = wire(settings)
    waker = Waker(lambda: drain(api, deps))
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop.set)

    async def on_message(job, token):  # noqa: ARG001  (the shape BullMQ calls)
        await waker.woken()
        return {"woken": True}

    queue = Worker(settings.queue, on_message, {"connection": settings.valkey_url})
    providers = ", ".join(sorted(settings.keys)) or "none"
    log.info("the AI worker is up; providers with a key: %s", providers)
    try:
        await waker.run(stop, settings.poll_seconds)
    finally:
        await queue.close()
        api.close()
        log.info("the AI worker has stopped")


def main() -> None:  # pragma: no cover
    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "INFO").upper(), format="%(asctime)s %(levelname)s %(message)s"
    )
    # The HTTP library logs every address it calls; the worker's own lines are enough.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    try:
        settings = load(os.environ)
    except SettingsError as err:
        # One line that names the setting, never its value.
        raise SystemExit(f"the AI worker cannot start: {err}") from None
    asyncio.run(serve(settings))


if __name__ == "__main__":  # pragma: no cover
    main()
