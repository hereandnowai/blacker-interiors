import json

import httpx
import pytest

from designos_ai_worker.api import Api, ApiError

TOKEN = "made-up-worker-token-" * 2


def api_with(handler, **more) -> tuple[Api, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    client = httpx.Client(transport=httpx.MockTransport(record))
    api = Api(
        "http://backend:3001/",
        host="designos.example.test",
        token=TOKEN,
        client=client,
        retry_after=(0, 0),
        **more,
    )
    return api, seen


def test_asks_for_the_next_job_as_the_platform_host_with_the_token():
    api, seen = api_with(lambda request: httpx.Response(200, json={"job": {"id": "j1"}}))
    assert api.claim() == {"id": "j1"}
    request = seen[0]
    assert str(request.url) == "http://backend:3001/internal/ai/claim"
    assert request.headers["host"] == "designos.example.test"
    assert request.headers["authorization"] == f"Bearer {TOKEN}"
    api.close()


def test_nothing_waiting_is_none():
    api, _ = api_with(lambda request: httpx.Response(200, json={"job": None}))
    assert api.claim() is None


def test_reports_and_hands_back():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/finish"):
            return httpx.Response(200, json={"recorded": True})
        return httpx.Response(200, json={"status": "waiting"})

    api, seen = api_with(handler)
    assert api.finish("j1", {"tenantId": "t1", "outcome": "final", "finalPath": "manual"}) is True
    assert api.release("j1", "t1", "x" * 900) == "waiting"
    assert seen[0].url.path == "/internal/ai/jobs/j1/finish"
    assert json.loads(seen[0].content) == {"tenantId": "t1", "outcome": "final", "finalPath": "manual"}
    assert seen[1].url.path == "/internal/ai/jobs/j1/release"
    assert json.loads(seen[1].content) == {"tenantId": "t1", "error": "x" * 500}


def test_a_report_is_sent_again_when_the_api_is_away_for_a_moment():
    answers = [httpx.Response(503), httpx.ConnectError("refused"), httpx.Response(200, json={"recorded": False})]

    def handler(request: httpx.Request) -> httpx.Response:
        nxt = answers.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt

    api, seen = api_with(handler)
    assert api.finish("j1", {}) is False
    assert len(seen) == 3


def test_gives_up_after_a_few_tries_and_says_why_without_the_token():
    api, seen = api_with(lambda request: httpx.Response(502, text="bad gateway"))
    with pytest.raises(ApiError, match="the API answered 502") as raised:
        api.finish("j1", {})
    assert len(seen) == 3
    assert TOKEN not in str(raised.value)

    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    api, seen = api_with(down)
    with pytest.raises(ApiError, match="could not be reached: ConnectError"):
        api.claim()
    # Asking for a job is not tried again at once: the next look does that.
    assert len(seen) == 1


def test_a_refusal_is_not_asked_again():
    body = {"error": {"code": "unapproved_model", "message": "no"}}
    api, seen = api_with(lambda request: httpx.Response(422, json=body))
    with pytest.raises(ApiError, match="the API answered 422 unapproved_model"):
        api.finish("j1", {})
    assert len(seen) == 1
    api, _ = api_with(lambda request: httpx.Response(404, json={"error": {"code": "not_found"}}))
    with pytest.raises(ApiError, match="404 not_found"):
        api.claim()


def test_asks_for_a_call_s_worth_of_the_shared_allowance():
    answers = [{"allowed": True, "used": 1, "cap": 2}, {"allowed": False, "used": 2, "cap": 2}]
    api, seen = api_with(lambda request: httpx.Response(200, json=answers.pop(0)))
    assert api.take("groq") is True
    assert api.take("groq") is False
    assert seen[0].url.path == "/internal/ai/pool"
    assert json.loads(seen[0].content) == {"provider": "groq"}


def test_fetches_the_covered_picture_of_a_job_and_says_when_there_is_none():
    def handler(request: httpx.Request) -> httpx.Response:
        if "job-1" in request.url.path:
            return httpx.Response(200, content=b"\x89PNG covered")
        return httpx.Response(404, json={"error": {"code": "not_found"}})

    api, seen = api_with(handler)
    assert api.picture("job-1", "tenant-1") == b"\x89PNG covered"
    assert seen[0].method == "GET"
    assert str(seen[0].url) == "http://backend:3001/internal/ai/jobs/job-1/picture?tenantId=tenant-1"
    assert seen[0].headers["authorization"] == f"Bearer {TOKEN}"
    with pytest.raises(ApiError, match="404 for the picture") as raised:
        api.picture("job-2", "tenant-1")
    assert raised.value.status == 404

    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    api, _ = api_with(down)
    with pytest.raises(ApiError, match="could not be reached") as raised:
        api.picture("job-1", "tenant-1")
    assert raised.value.status is None
