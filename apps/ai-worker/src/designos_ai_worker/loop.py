"""When the worker looks for jobs: when the queue wakes it, and every so often in any case.

The jobs are rows at the API; a message on the `ai` queue only says "look now". If a message is lost, or a job
was put back because its worker went silent, the regular look finds it.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable

from .api import ApiError

log = logging.getLogger("designos.ai")


# The API wakes the worker inside the request that records a job, a moment before that request is committed. A
# look that comes at once may therefore find nothing; it is repeated after these pauses before the wake-up is
# taken as answered. (The regular look would find the job too, but only half a minute later.)
LOOK_AGAIN_AFTER = (0.3, 1.0)


class Waker:
    """Runs `look` (which takes jobs until none waits) one at a time, however often it is asked."""

    def __init__(self, look: Callable[[], int], look_again_after: tuple[float, ...] = LOOK_AGAIN_AFTER) -> None:
        self._look = look
        self._lock = asyncio.Lock()
        self._again = False
        self._took = 0
        self._look_again_after = look_again_after

    async def woken(self) -> None:
        """A wake-up from the queue: looks now, and again shortly after if nothing was there yet."""
        for pause in (0.0, *self._look_again_after):
            if pause:
                await asyncio.sleep(pause)
            before = self._took
            await self.wake()
            if self._took > before:
                return

    async def wake(self) -> None:
        if self._lock.locked():
            # A look is under way; what arrived meanwhile is seen by one more look after it.
            self._again = True
            return
        async with self._lock:
            while True:
                self._again = False
                try:
                    self._took += await asyncio.to_thread(self._look) or 0
                except ApiError as err:
                    # The API may be away for a moment; the next look tries again. One line, not a trace.
                    log.warning("looking for jobs failed: %s", err)
                except Exception:  # noqa: BLE001  (a look must never end the worker)
                    log.exception("looking for jobs failed")
                if not self._again:
                    return

    async def run(self, stop: asyncio.Event, every_seconds: float) -> None:
        """Looks now, and then every so often, until told to stop."""
        while not stop.is_set():
            await self.wake()
            try:
                await asyncio.wait_for(stop.wait(), timeout=every_seconds)
            except TimeoutError:
                pass
