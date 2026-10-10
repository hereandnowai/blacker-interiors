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


class Waker:
    """Runs `look` (which takes jobs until none waits) one at a time, however often it is asked."""

    def __init__(self, look: Callable[[], int]) -> None:
        self._look = look
        self._lock = asyncio.Lock()
        self._again = False

    async def wake(self) -> None:
        if self._lock.locked():
            # A look is under way; what arrived meanwhile is seen by one more look after it.
            self._again = True
            return
        async with self._lock:
            while True:
                self._again = False
                try:
                    await asyncio.to_thread(self._look)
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
