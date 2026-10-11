"""The worker's only way to the data: the API's `/internal/ai` (ADR-0012). It has no database of its own.

It asks for the next job, and says what became of it. The token is sent on every call and never logged.
"""

from __future__ import annotations

import time
from typing import Any

import httpx


class ApiError(RuntimeError):
    """The API did not take a call; the message has the status and the API's own code, never a secret."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class Api:
    def __init__(
        self,
        base_url: str,
        *,
        host: str,
        token: str,
        client: httpx.Client | None = None,
        retry_after: tuple[float, ...] = (0.5, 2.0),
    ) -> None:
        self._client = client or httpx.Client(timeout=30.0)
        self._base = base_url.rstrip("/") + "/internal/ai"
        self._headers = {"Host": host, "Authorization": f"Bearer {token}", "Accept": "application/json"}
        self._retry_after = retry_after

    def _post(self, path: str, body: dict[str, Any] | None = None, *, retries: bool = False) -> dict[str, Any]:
        waits = self._retry_after if retries else ()
        for attempt in range(len(waits) + 1):
            try:
                response = self._client.post(self._base + path, json=body or {}, headers=self._headers)
            except httpx.HTTPError as err:
                failure = ApiError(f"the API could not be reached: {type(err).__name__}")
            else:
                if response.status_code < 300:
                    return response.json()
                code = ""
                try:
                    code = str(response.json().get("error", {}).get("code", ""))
                except ValueError:
                    pass
                failure = ApiError(f"the API answered {response.status_code} {code}".strip(), response.status_code)
                if response.status_code < 500:
                    # Asking again would get the same answer.
                    raise failure
            if attempt < len(waits):
                time.sleep(waits[attempt])
        raise failure

    def claim(self) -> dict[str, Any] | None:
        """The next waiting job, or None."""
        return self._post("/claim").get("job")

    def finish(self, job_id: str, report: dict[str, Any]) -> bool:
        """Says what became of a job. False when the API had it as finished already.

        Tried again a few times when the API cannot be reached: the answer was paid for with a call.
        """
        return bool(self._post(f"/jobs/{job_id}/finish", report, retries=True).get("recorded"))

    def release(self, job_id: str, tenant_id: str, error: str) -> str | None:
        """Hands back a job that broke; it waits again or is given up."""
        body = {"tenantId": tenant_id, "error": (error or "error")[:500]}
        return self._post(f"/jobs/{job_id}/release", body).get("status")

    def picture(self, job_id: str, tenant_id: str) -> bytes:
        """The covered copy of the picture a job is about: the only picture the API hands out.

        What is personal on it was covered on our own server before the job could be asked for at all.
        """
        try:
            response = self._client.get(
                f"{self._base}/jobs/{job_id}/picture", params={"tenantId": tenant_id}, headers=self._headers
            )
        except httpx.HTTPError as err:
            raise ApiError(f"the API could not be reached: {type(err).__name__}") from err
        if response.status_code != 200:
            raise ApiError(f"the API answered {response.status_code} for the picture", response.status_code)
        return response.content

    def take(self, provider: str) -> bool:
        """One call's worth of a provider's daily allowance, which every workspace shares.

        False when the day's allowance is used up.
        """
        return bool(self._post("/pool", {"provider": provider}).get("allowed"))

    def close(self) -> None:
        self._client.close()
