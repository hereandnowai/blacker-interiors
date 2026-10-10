"""The shared allowance of each provider (PRD 7.4, 7.6): the platform has one account there, for every workspace.

Before a call the worker asks here. Three things can hold a call back:

- the minute: a provider takes only so many calls a minute. The worker then waits for room, so jobs queue up
  instead of being refused. It runs one job at a time and is handed jobs workspace by workspace, so the wait is
  shared fairly.
- the day: the API counts every call of the installation; when the day's allowance is used up, the provider is
  not called and the job goes on with the next model, or by hand.
- a rate limit the provider itself reported: that model is left alone for a minute, then one call tries again.
  So a provider that says "too many" is asked at most once a minute, never in a storm.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping

from .allowlist import Step

MINUTE = 60.0


class Pool:
    def __init__(
        self,
        *,
        per_minute: Mapping[str, int],
        take_daily: Callable[[str], bool],
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
        pause_seconds: float = MINUTE,
    ) -> None:
        self._per_minute = per_minute
        self._take_daily = take_daily
        self._clock = clock
        self._sleep = sleep
        self._pause = pause_seconds
        self._calls: dict[str, list[float]] = {}
        self._paused: dict[str, float] = {}

    def enter(self, step: Step) -> str | None:
        """Called just before a call. None when it may be made (after waiting for room in the minute, if need
        be); otherwise why not: "rate_limited" or "pool_used"."""
        key = f"{step.provider}:{step.model}"
        until = self._paused.get(key)
        if until is not None:
            if self._clock() < until:
                return "rate_limited"
            # The pause is over: this call is the one that tries again.
            del self._paused[key]
        cap = self._per_minute.get(step.provider, 0)
        if cap <= 0:
            return "pool_used"
        calls = self._calls.setdefault(step.provider, [])
        now = self._clock()
        calls[:] = [at for at in calls if now - at < MINUTE]
        if len(calls) >= cap:
            self._sleep(calls[0] + MINUTE - now)
            now = self._clock()
            calls[:] = [at for at in calls if now - at < MINUTE]
        if not self._take_daily(step.provider):
            return "pool_used"
        calls.append(now)
        return None

    def rate_limited(self, step: Step) -> None:
        """The provider said "too many" for this model: it is left alone for a minute."""
        self._paused[f"{step.provider}:{step.model}"] = self._clock() + self._pause
