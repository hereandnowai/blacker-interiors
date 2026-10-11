import asyncio
import base64

import httpx
import pytest

from designos_ai_worker import allowlist, main
from designos_ai_worker.api import Api, ApiError
from designos_ai_worker.breaker import CircuitBreaker
from designos_ai_worker.loop import Waker
from designos_ai_worker.models import CallSettings
from designos_ai_worker.pool import Pool
from designos_ai_worker.settings import load
from designos_ai_worker.worker import ClaimedJob, Deps, drain, process

from .fakes import ProviderError, scripted

APPROVED = allowlist.load()
FIRST, SECOND, *_ = APPROVED.chain("text.generate", "staff")
WORDS = {
    "language": "English",
    "room": "Living",
    "kind": "living room",
    "style": "Modern",
    "chosen": "flooring: oak",
    "items": "sofa",
    "notes": "",
}


def raw_job(**over):
    job = {
        "id": "job-1",
        "tenantId": "tenant-1",
        "task": "text.generate",
        "audience": "staff",
        "promptVersion": "deck-wording.v1",
        "input": dict(WORDS),
        "attempt": 1,
        "context": {
            "aiEnabled": True,
            "aiPolicy": "on",
            "tenantRegion": "IN",
            "actorCountry": None,
            "consented": True,
        },
    }
    context = over.pop("context", {})
    return {**job, **over, "context": {**job["context"], **context}}


def deps_with(groq, google=None, keys=("groq", "google-ai-studio"), **more) -> Deps:
    by_provider = {"groq": groq, "google-ai-studio": google or scripted()}
    return Deps(
        approved=APPROVED,
        model_for=lambda step, how: by_provider[step.provider],
        has_key=lambda step: step.provider in keys,
        breaker=CircuitBreaker(),
        **more,
    )


def run(groq, google=None, deps=None, **over):
    return process(ClaimedJob.from_api(raw_job(**over)), deps or deps_with(groq, google))


def test_fills_the_prompt_and_reports_the_answer_with_what_it_cost():
    groq = scripted("A calm living room in warm white.")
    report = run(groq)
    assert report == {
        "tenantId": "tenant-1",
        "outcome": "ok",
        "result": {"text": "A calm living room in warm white."},
        "provider": "groq",
        "model": FIRST.model,
        "regionExcluded": False,
        "calls": [
            {
                "provider": "groq",
                "model": FIRST.model,
                "outcome": "ok",
                "inputTokens": 11,
                "outputTokens": 7,
                "latencyMs": report["calls"][0]["latencyMs"],
            }
        ],
    }
    system, human = groq.seen[0]
    assert "Write in English." in system.content and human.content.startswith("Room: Living")


def test_a_failed_call_is_reported_by_its_kind_and_the_next_model_answers():
    # The first approved model is rate-limited; the second, here of the same provider, answers.
    groq = scripted(ProviderError(429), "Words from the second model.")
    report = run(groq)
    assert report["outcome"] == "fallback" and report["model"] == SECOND.model
    assert [(c["model"], c["outcome"]) for c in report["calls"]] == [
        (FIRST.model, "rate_limited"),
        (SECOND.model, "ok"),
    ]


def test_ends_on_the_final_path_with_the_reason_when_nobody_may_or_can_answer():
    groq = scripted("never asked")
    for context, reason in (
        ({"aiEnabled": False}, "ai_not_enabled"),
        ({"aiPolicy": "off"}, "policy_off"),
        ({"consented": False}, "consent_declined"),
        ({"tenantRegion": "DE"}, "region_manual"),
    ):
        report = run(groq, context=context)
        assert (report["outcome"], report["finalPath"], report["reason"]) == ("final", "feature_hidden", reason)
        assert report["calls"] == [] and "result" not in report
    assert run(groq, context={"tenantRegion": "DE"})["regionExcluded"] is True
    assert groq.seen == []
    # Everybody failed: the calls are still reported.
    failing = scripted(ProviderError(500), ProviderError(500))
    report = run(failing, scripted(ProviderError(503)))
    assert (report["outcome"], report["reason"]) == ("final", "all_failed")
    assert [c["outcome"] for c in report["calls"]] == ["server", "server", "server"]


def test_a_provider_without_a_key_is_left_out_of_the_chain():
    # No key for Google AI Studio: when both Groq models fail, nobody else is asked.
    groq, google = scripted(ProviderError(429), ProviderError(429)), scripted("never asked")
    report = process(ClaimedJob.from_api(raw_job()), deps_with(groq, google, keys=("groq",)))
    assert report["reason"] == "all_failed" and google.seen == []
    # No key at all: nothing is called, and the reason says so.
    report = process(ClaimedJob.from_api(raw_job()), deps_with(scripted("x"), keys=()))
    assert (report["outcome"], report["reason"], report["calls"]) == ("final", "no_key", [])


def test_a_job_that_cannot_be_run_ends_on_its_final_path(tmp_path):
    groq = scripted("never asked")
    assert run(groq, promptVersion="no-such-prompt.v1")["reason"] == "prompt_unknown"
    assert run(groq, promptVersion="../x.v1")["reason"] == "prompt_unknown"
    assert run(groq, input={"room": "Living"})["reason"] == "input_incomplete"
    assert run(groq, input="not a set of fields")["reason"] == "input_incomplete"
    # A task of the allow-list that the worker does not do yet: its own final path.
    report = run(groq, task="moderation.check")
    assert (report["finalPath"], report["reason"]) == ("staff_review", "task_not_built")
    # A prompt that is for another task.
    (tmp_path / "other.v1").write_text("task: moderation.check\n--- human\nHi", encoding="utf-8")
    report = process(ClaimedJob.from_api(raw_job(promptVersion="other.v1")), deps_with(groq, prompts_dir=tmp_path))
    assert report["reason"] == "prompt_unknown"
    assert groq.seen == []


class StubApi:
    """The API as the loop sees it: jobs to hand out, and what it was told."""

    def __init__(self, jobs, finish_error=None):
        self.jobs = list(jobs)
        self.finished: list[tuple[str, dict]] = []
        self.released: list[tuple[str, str, str]] = []
        self.finish_error = finish_error

    def claim(self):
        return self.jobs.pop(0) if self.jobs else None

    def finish(self, job_id, report):
        if self.finish_error:
            raise self.finish_error
        self.finished.append((job_id, report))
        return True

    def release(self, job_id, tenant_id, error):
        self.released.append((job_id, tenant_id, error))
        return "waiting"


def test_takes_jobs_until_none_waits_and_hands_back_one_that_broke():
    api = StubApi([raw_job(id="a"), raw_job(id="b"), raw_job(id="c")])
    deps = deps_with(scripted("One.", "Three."))

    def model_for(step, how, inner=deps.model_for, seen=[]):  # noqa: B006  (counts across calls on purpose)
        seen.append(step)
        if len(seen) == 2:
            raise RuntimeError("something unforeseen with a secret in its message")
        return inner(step, how)

    # The second job breaks while its chain is put together.
    deps.model_for = model_for
    deps.has_key = lambda step: step == FIRST
    assert drain(api, deps) == 3
    assert [(job_id, report["result"]["text"]) for job_id, report in api.finished] == [
        ("a", "One."),
        ("c", "Three."),
    ]
    # Only the kind of error is passed on, never its words.
    assert api.released == [("b", "tenant-1", "RuntimeError")]
    assert drain(api, deps) == 0


def test_a_report_the_api_does_not_take_does_not_stop_the_next_job():
    api = StubApi([raw_job(id="a"), raw_job(id="b")], finish_error=ApiError("the API answered 503"))
    assert drain(api, deps_with(scripted("One.", "Two."))) == 2
    assert api.finished == [] and api.released == []


def test_looks_one_at_a_time_and_once_more_for_what_arrived_meanwhile():
    async def scenario():
        looks: list[int] = []
        gate = asyncio.Event()
        loop = asyncio.get_running_loop()

        def look() -> int:
            looks.append(len(looks))
            if len(looks) == 1:
                # The first look is still under way while two more wake-ups arrive.
                asyncio.run_coroutine_threadsafe(gate.wait(), loop).result(timeout=5)
            return 0

        waker = Waker(look)
        first = asyncio.create_task(waker.wake())
        while not looks:
            await asyncio.sleep(0.01)
        await waker.wake()
        await waker.wake()
        gate.set()
        await first
        return looks

    assert asyncio.run(scenario()) == [0, 1]


def test_keeps_looking_every_so_often_until_told_to_stop_whatever_a_look_does():
    async def scenario():
        looks = 0
        stop = asyncio.Event()

        def look() -> int:
            nonlocal looks
            looks += 1
            if looks == 1:
                raise ApiError("the API could not be reached: ConnectError")
            if looks == 2:
                raise RuntimeError("something unforeseen")
            if looks == 4:
                stop.set()
            return 0

        await asyncio.wait_for(Waker(look).run(stop, every_seconds=0.01), timeout=5)
        return looks

    assert asyncio.run(scenario()) == 4


def test_wires_the_worker_from_its_settings_without_calling_anyone():
    settings = load(
        {
            "API_INTERNAL_URL": "http://backend:3001",
            "PUBLIC_URL": "https://designos.example.test",
            "AI_WORKER_TOKEN": "t" * 40,
            "VALKEY_URL": "redis://valkey:6379",
            "GROQ_API_KEY": "test-key-" * 4,
        }
    )
    api, deps = main.wire(settings)
    assert isinstance(api, Api)
    assert deps.has_key(FIRST) is True
    google = next(s for s in APPROVED.chain("text.generate", "staff") if s.provider == "google-ai-studio")
    assert deps.has_key(google) is False
    # Each task calls its models the way config/ai-tasks.json says.
    how = deps.calls["text.generate"]
    model = deps.model_for(FIRST, how)
    assert type(model).__name__ == "ChatGroq"
    assert (model.max_tokens, model.reasoning_effort, model.request_timeout) == (
        how.max_output_tokens,
        how.reasoning_effort,
        how.timeout_seconds,
    )
    assert set(deps.calls) == set(APPROVED.chains) - {"image.concept"}
    assert deps.pool is not None
    api.close()


def test_the_whole_way_from_the_api_and_back():
    """The loop against the API's addresses (as a stand-in transport): claim, run, finish."""
    told: list[dict] = []
    jobs = [raw_job(id="a")]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/claim"):
            return httpx.Response(200, json={"job": jobs.pop(0) if jobs else None})
        import json

        told.append({"path": request.url.path, **json.loads(request.content)})
        return httpx.Response(200, json={"recorded": True})

    api = Api(
        "http://backend:3001",
        host="h",
        token="t" * 40,
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )
    assert drain(api, deps_with(scripted("Words."))) == 1
    assert told[0]["path"] == "/internal/ai/jobs/a/finish"
    assert (told[0]["tenantId"], told[0]["outcome"], told[0]["result"]) == ("tenant-1", "ok", {"text": "Words."})


@pytest.mark.parametrize("missing", ["id", "tenantId", "context"])
def test_a_job_without_what_it_must_have_is_not_guessed_at(missing):
    raw = raw_job()
    del raw[missing]
    with pytest.raises(KeyError):
        ClaimedJob.from_api(raw)


def test_a_task_calls_its_models_the_way_its_settings_say():
    asked = []

    def model_for(step, how):
        asked.append(how)
        return scripted("Words.")

    deps = deps_with(scripted())
    deps.model_for = model_for
    deps.calls = {"text.generate": CallSettings(timeout_seconds=12, max_output_tokens=345, reasoning_effort="low")}
    assert process(ClaimedJob.from_api(raw_job()), deps)["outcome"] == "ok"
    assert asked[0] == CallSettings(timeout_seconds=12, max_output_tokens=345, reasoning_effort="low")
    # A task without settings of its own gets the usual ones.
    deps.calls = {}
    process(ClaimedJob.from_api(raw_job()), deps)
    assert asked[-1] == CallSettings()


def test_the_shared_allowance_is_asked_before_every_call_and_a_used_up_one_ends_by_hand():
    taken = []
    pool = Pool(per_minute={"groq": 5, "google-ai-studio": 5}, take_daily=lambda p: taken.append(p) or True)
    report = process(ClaimedJob.from_api(raw_job()), deps_with(scripted("Words."), pool=pool))
    assert report["outcome"] == "ok" and taken == ["groq"]
    # Today's allowance is used up at every provider: nobody is called, and the reason says so.
    groq = scripted("never asked")
    used_up = Pool(per_minute={"groq": 5, "google-ai-studio": 5}, take_daily=lambda p: False)
    report = process(ClaimedJob.from_api(raw_job()), deps_with(groq, pool=used_up))
    assert (report["outcome"], report["reason"], report["calls"]) == ("final", "pool_used", [])
    assert groq.seen == []


def test_a_job_is_handed_back_when_the_allowance_cannot_be_asked_about():
    def away(provider):
        raise ApiError("the API could not be reached: ConnectError")

    api = StubApi([raw_job(id="a")])
    groq = scripted("never asked")
    assert (
        drain(api, deps_with(groq, pool=Pool(per_minute={"groq": 5, "google-ai-studio": 5}, take_daily=away))) == 1
    )
    # Not sent to the manual path for something that is the API's trouble: handed back to be tried again.
    assert api.finished == [] and api.released == [("a", "tenant-1", "ApiError")]
    assert groq.seen == []


PICTURE = b"\x89PNG covered copy"
ROOMS = (
    '```json\n{"rooms": ['
    '{"name": "BED ROOM", "type": "bedroom", "width": "10\'0\\"", "length": "12\'0\\"", "sure": true}, '
    '{"name": "BALCONY", "type": "balcony", "sure": false}], "unit": "ft"}\n```'
)


def plan_job(**over):
    return raw_job(
        task="floorplan.read",
        promptVersion="floorplan-read.v1",
        input={"readingId": "reading-1", "hint": "Bare numbers are usually feet."},
        **over,
    )


def test_reads_a_plan_s_rooms_from_the_covered_picture_and_nothing_else():
    asked = []

    def picture(job):
        asked.append(job.id)
        return PICTURE

    vision = scripted(ROOMS)
    report = process(ClaimedJob.from_api(plan_job()), deps_with(vision, picture=picture))
    assert report["outcome"] == "ok" and asked == ["job-1"]
    # What was not written on the drawing is left out, not sent as nothing.
    assert report["result"] == {
        "rooms": [
            {"name": "BED ROOM", "type": "bedroom", "width": "10'0\"", "length": "12'0\"", "sure": True},
            {"name": "BALCONY", "type": "balcony", "sure": False},
        ],
        "unit": "ft",
    }
    system, human = vision.seen[0]
    assert "covered with plain grey boxes on purpose" in system.content
    words, image = human.content
    assert words == {"type": "text", "text": "Read the rooms of this floor plan. Bare numbers are usually feet."}
    # The picture is in the message itself, as base64: never uploaded to a provider's file store.
    assert image == {
        "type": "image_url",
        "image_url": {"url": "data:image/png;base64," + base64.b64encode(PICTURE).decode()},
    }


def test_an_answer_that_is_not_the_rooms_asked_for_is_corrected_once_by_the_same_model():
    vision = scripted('{"rooms": [{"name": "BED ROOM", "type": "garage", "sure": true}]}', ROOMS)
    report = process(ClaimedJob.from_api(plan_job()), deps_with(vision, picture=lambda job: PICTURE))
    assert report["outcome"] == "repaired" and len(report["result"]["rooms"]) == 2
    assert [c["outcome"] for c in report["calls"]] == ["invalid_output", "ok"]
    # The second time it is told what was wrong and shown its own answer; the picture is not sent again.
    system, human = vision.seen[1]
    assert "could not be taken" in system.content
    assert "What was wrong with it:" in human.content and '"garage"' in human.content
    assert isinstance(human.content, str)


def test_without_a_covered_picture_a_plan_is_not_read_at_all():
    vision = scripted(ROOMS)
    # A worker that was given no way to fetch pictures, a job whose picture is not there, an empty file.
    assert process(ClaimedJob.from_api(plan_job()), deps_with(vision))["reason"] == "picture_missing"

    def gone(job):
        raise ApiError("the API answered 404 for the picture", 404)

    report = process(ClaimedJob.from_api(plan_job()), deps_with(vision, picture=gone))
    assert (report["outcome"], report["finalPath"], report["reason"]) == ("final", "manual", "picture_missing")
    assert process(ClaimedJob.from_api(plan_job()), deps_with(vision, picture=lambda job: b""))["reason"] == (
        "picture_missing"
    )
    assert vision.seen == []

    # The API being away is another matter: the job is handed back and tried again.
    def away(job):
        raise ApiError("the API could not be reached: ConnectError")

    api = StubApi([plan_job(id="p")])
    assert drain(api, deps_with(vision, picture=away)) == 1
    assert api.finished == [] and api.released == [("p", "tenant-1", "ApiError")]


def test_a_visitor_s_plan_never_reaches_google():
    groq, google = scripted(ProviderError(429)), scripted(ROOMS)
    report = process(
        ClaimedJob.from_api(plan_job(audience="visitor")), deps_with(groq, google, picture=lambda job: PICTURE)
    )
    assert (report["outcome"], report["reason"]) == ("final", "all_failed")
    assert google.seen == []


def test_a_wake_up_that_comes_before_the_job_is_saved_looks_again_shortly_after():
    async def scenario(there_from: int):
        looks = 0

        def look() -> int:
            nonlocal looks
            looks += 1
            # The job is saved a moment after the wake-up was sent.
            return 1 if looks >= there_from else 0

        await asyncio.wait_for(Waker(look, look_again_after=(0.01, 0.02)).woken(), timeout=5)
        return looks

    # There at once: one look. There after the first pause: two. Never there: three looks, then it lets go.
    assert asyncio.run(scenario(1)) == 1
    assert asyncio.run(scenario(2)) == 2
    assert asyncio.run(scenario(99)) == 3
