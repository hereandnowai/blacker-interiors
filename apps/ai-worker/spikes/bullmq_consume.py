"""Q39, fourth check: a job put on a queue by the TypeScript BullMQ is taken and answered by the Python BullMQ.

    uv run python spikes/bullmq_consume.py <queue name> <redis url>

Takes one job, answers with what it was handed, and ends. No model is called.
"""

from __future__ import annotations

import asyncio
import sys

from bullmq import Worker


async def main(queue: str, url: str) -> None:
    done = asyncio.Event()

    async def process(job, token):  # noqa: ARG001  (the shape BullMQ calls)
        answer = {
            "name": job.name,
            "tenantId": job.data.get("tenantId"),
            "echo": job.data.get("note"),
            "by": "python",
        }
        done.set()
        return answer

    worker = Worker(queue, process, {"connection": url})
    try:
        await asyncio.wait_for(done.wait(), timeout=30)
        # The answer is written back after the processor returns: give it a moment before closing.
        await asyncio.sleep(1)
    finally:
        await worker.close()


asyncio.run(main(sys.argv[1], sys.argv[2]))
