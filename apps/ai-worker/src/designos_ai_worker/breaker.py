"""A circuit breaker for each provider and model (ADR-0006).

After five failures within a minute a model is left alone for five minutes; then one call is let through, and
its outcome decides whether it is used again. So a free tier that is refusing calls is not hammered. The state
is kept behind a small interface: in memory here, and in Valkey when several workers share it.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field

FAILURES_TO_OPEN = 5
WINDOW_SECONDS = 60.0
OPEN_SECONDS = 300.0


@dataclass
class _State:
    failures: list[float] = field(default_factory=list)
    opened_at: float | None = None
    probing: bool = False


class CircuitBreaker:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._states: dict[str, _State] = {}

    def _state(self, key: str) -> _State:
        return self._states.setdefault(key, _State())

    def allows(self, key: str) -> bool:
        """Whether a call may be made now. After the pause, exactly one call is let through to try."""
        state = self._state(key)
        if state.opened_at is None:
            return True
        if self._clock() - state.opened_at < OPEN_SECONDS:
            return False
        if state.probing:
            return False
        state.probing = True
        return True

    def succeeded(self, key: str) -> None:
        self._states[key] = _State()

    def failed(self, key: str) -> None:
        state = self._state(key)
        now = self._clock()
        if state.opened_at is not None:
            # The one call that was let through failed too: the pause starts again.
            state.opened_at = now
            state.probing = False
            return
        state.failures = [at for at in state.failures if now - at < WINDOW_SECONDS] + [now]
        if len(state.failures) >= FAILURES_TO_OPEN:
            state.opened_at = now
            state.failures = []

    def is_open(self, key: str) -> bool:
        return self._state(key).opened_at is not None
