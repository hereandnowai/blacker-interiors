from dataclasses import replace

import pytest
from langchain_core.prompts import ChatPromptTemplate
from pydantic import BaseModel

from designos_ai_worker import allowlist
from designos_ai_worker.breaker import CircuitBreaker
from designos_ai_worker.metering import error_class
from designos_ai_worker.parsing import InvalidOutput, parse_as, text_of
from designos_ai_worker.policy import JobContext
from designos_ai_worker.router import run_task

from .fakes import ProviderError, scripted

APPROVED = allowlist.load()
PROMPT = ChatPromptTemplate.from_template("List the rooms of: {text}")
REPAIR = ChatPromptTemplate.from_template("Your answer was not valid ({errors}). Answer again. It was: {output}")
JOB = JobContext(
    task="floorplan.read",
    audience="staff",
    ai_enabled=True,
    policy="on",
    tenant_region="IN",
    actor_country="IN",
    consented=True,
)
GOOD = '```json\n{"rooms": ["Bedroom", "Kitchen"]}\n```'


class Rooms(BaseModel):
    rooms: list[str]


def models(**by_provider):
    """A stand-in model for each provider, and the list of steps that were asked for one."""
    asked = []

    def model_for(step):
        asked.append(step.provider)
        return by_provider[step.provider.replace("-", "_")]

    return model_for, asked


def run(model_for, job=JOB, breaker=None, schema=Rooms, repair=None):
    return run_task(
        approved=APPROVED,
        job=job,
        prompt=PROMPT,
        inputs={"text": "a flat"},
        model_for=model_for,
        breaker=breaker or CircuitBreaker(),
        schema=schema,
        repair=repair,
    )


def test_the_first_model_answers_and_what_it_cost_is_recorded():
    groq, google = scripted(GOOD), scripted(GOOD)
    model_for, _ = models(groq=groq, google_ai_studio=google)
    result = run(model_for)
    assert result.outcome == "ok" and result.value == Rooms(rooms=["Bedroom", "Kitchen"])
    assert result.step == APPROVED.chain("floorplan.read", "staff")[0]
    assert len(groq.seen) == 1 and len(google.seen) == 0
    [call] = result.calls
    assert (call.provider, call.model, call.outcome) == ("groq", result.step.model, "ok")
    assert (call.input_tokens, call.output_tokens) == (11, 7) and call.latency_ms >= 0


def test_a_rate_limited_first_model_hands_over_to_the_next():
    # PRD 12.2: primary returns 429 > fallback 1 used.
    groq, google = scripted(ProviderError(429)), scripted(GOOD)
    model_for, _ = models(groq=groq, google_ai_studio=google)
    result = run(model_for)
    assert result.outcome == "fallback" and result.step.provider == "google-ai-studio"
    assert [(c.provider, c.outcome, c.error_class) for c in result.calls] == [
        ("groq", "failed", "rate_limited"),
        ("google-ai-studio", "ok", None),
    ]


def test_when_every_model_fails_the_person_is_offered_the_manual_path():
    # PRD 12.2: all providers fail > manual path offered.
    model_for, _ = models(groq=scripted(ProviderError(503)), google_ai_studio=scripted(TimeoutError("slow")))
    result = run(model_for)
    assert (result.outcome, result.final, result.blocked, result.value) == ("final", "manual", "all_failed", None)
    assert [c.error_class for c in result.calls] == ["server", "timeout"]
    # A task whose end is another one says that one.
    text = run(
        model_for=models(groq=scripted(ProviderError(500), ProviderError(500)))[0],
        job=replace(JOB, task="text.generate", policy="groq_only"),
        schema=None,
    )
    assert (text.outcome, text.final) == ("final", "feature_hidden")


def test_no_model_is_asked_when_the_job_may_not_use_ai():
    # PRD 12.2: policy off > no cloud call; PRD 12.4: not enabled, consent declined.
    for blocked, why in (
        (replace(JOB, policy="off"), "policy_off"),
        (replace(JOB, ai_enabled=False), "ai_not_enabled"),
        (replace(JOB, consented=False), "consent_declined"),
        (replace(JOB, tenant_region="DE"), "region_manual"),
    ):
        groq, google = scripted(GOOD), scripted(GOOD)
        model_for, asked = models(groq=groq, google_ai_studio=google)
        result = run(model_for, job=blocked)
        assert (result.outcome, result.blocked, result.final) == ("final", why, "manual")
        assert asked == [] and groq.seen == [] and google.seen == [] and result.calls == []


def test_groq_only_and_people_in_excluded_regions_never_reach_google():
    # PRD 12.2: groq_only > no AI Studio call. PRD 12.4: EEA visitor > no AI Studio call; visitors never.
    for job in (
        replace(JOB, policy="groq_only"),
        replace(JOB, actor_country="DE"),
        replace(JOB, audience="visitor"),
        replace(JOB, audience="client"),
    ):
        google = scripted(GOOD)
        model_for, asked = models(groq=scripted(ProviderError(429)), google_ai_studio=google)
        result = run(model_for, job=job)
        assert asked == ["groq"] and google.seen == []
        assert (result.outcome, result.blocked) == ("final", "all_failed")
    assert run(models(groq=scripted(GOOD))[0], job=replace(JOB, actor_country="DE")).region_excluded is True


def test_an_answer_that_is_not_what_was_asked_for_is_repaired_once_then_handed_over():
    # One repair pass with the same model.
    groq = scripted("The rooms are a bedroom and a kitchen.", GOOD)
    result = run(models(groq=groq, google_ai_studio=scripted(GOOD))[0], repair=REPAIR)
    assert result.outcome == "repaired" and result.step.provider == "groq"
    assert "was not valid" in str(groq.seen[1][0].content) and "bedroom and a kitchen" in str(
        groq.seen[1][0].content
    )
    assert [c.outcome for c in result.calls] == ["invalid_output", "ok"]
    # Still wrong after the repair: the next model is asked.
    google = scripted(GOOD)
    result = run(models(groq=scripted("no", "still no"), google_ai_studio=google)[0], repair=REPAIR)
    assert result.outcome == "fallback" and len(google.seen) == 1
    assert [c.outcome for c in result.calls] == ["invalid_output", "invalid_output", "ok"]
    # Without a repair prompt it is handed over at once.
    result = run(models(groq=scripted("no"), google_ai_studio=scripted(GOOD))[0])
    assert result.outcome == "fallback" and [c.outcome for c in result.calls] == ["invalid_output", "ok"]


def test_a_text_task_gives_the_text_as_it_came():
    model_for, _ = models(groq=scripted("A calm bedroom in walnut."))
    result = run(model_for, job=replace(JOB, task="text.generate", policy="groq_only"), schema=None)
    assert (result.outcome, result.value) == ("ok", "A calm bedroom in walnut.")


def test_a_model_that_keeps_failing_is_left_alone_and_tried_again_later():
    class Clock:
        now = 0.0

        def __call__(self):
            return self.now

    clock = Clock()
    breaker = CircuitBreaker(clock)
    job = replace(JOB, policy="groq_only")
    for _ in range(5):
        run(models(groq=scripted(ProviderError(503)))[0], job=job, breaker=breaker)
    groq = scripted(GOOD)
    model_for, asked = models(groq=groq)
    held = run(model_for, job=job, breaker=breaker)
    assert (held.outcome, held.blocked) == ("final", "breaker_open") and asked == [] and groq.seen == []
    # With both in the chain, the open one is skipped and the other answers as the first that could be asked.
    skipped = run(models(groq=scripted(GOOD), google_ai_studio=scripted(GOOD))[0], breaker=breaker)
    assert skipped.outcome == "ok" and skipped.step.provider == "google-ai-studio"
    clock.now += 301
    again = run(models(groq=scripted(GOOD))[0], job=job, breaker=breaker)
    assert again.outcome == "ok" and not breaker.is_open(f"groq:{again.step.model}")


def test_a_request_the_provider_refuses_as_malformed_does_not_count_against_it():
    breaker = CircuitBreaker()
    job = replace(JOB, policy="groq_only")
    for _ in range(6):
        run(models(groq=scripted(ProviderError(400)))[0], job=job, breaker=breaker)
    assert run(models(groq=scripted(GOOD))[0], job=job, breaker=breaker).outcome == "ok"


def test_errors_are_named_by_what_they_say_of_themselves():
    class RateLimitError(Exception):
        pass

    class APIConnectionError(Exception):
        pass

    class WithResponse(Exception):
        response = type("R", (), {"status_code": 502})()

    assert error_class(ProviderError(429)) == "rate_limited" and error_class(RateLimitError()) == "rate_limited"
    assert error_class(TimeoutError()) == "timeout" and error_class(ProviderError(404)) == "refused"
    assert error_class(WithResponse()) == "server" and error_class(APIConnectionError()) == "network"
    assert error_class(ConnectionError()) == "network" and error_class(ValueError("x")) == "error"


def test_answers_are_read_from_a_fenced_block_plain_json_or_pieces():
    assert parse_as(Rooms, GOOD) == Rooms(rooms=["Bedroom", "Kitchen"])
    assert parse_as(Rooms, '{"rooms": []}') == Rooms(rooms=[])
    assert (
        text_of(type("M", (), {"content": [{"type": "text", "text": "a"}, "b", {"type": "other"}, 3]})()) == "ab"
    )
    for wrong in ("no json here", '{"rooms": "bedroom"}', "```json\n[1, 2]\n```"):
        with pytest.raises(InvalidOutput):
            parse_as(Rooms, wrong)


def test_a_model_the_provider_rate_limited_is_reported_to_the_shared_allowance():
    from designos_ai_worker.pool import Pool

    pool = Pool(per_minute={"groq": 9, "google-ai-studio": 9}, take_daily=lambda provider: True)
    groq, google = scripted(ProviderError(429)), scripted(GOOD, GOOD)
    model_for, _ = models(groq=groq, google_ai_studio=google)
    first = run_task(
        approved=APPROVED,
        job=JOB,
        prompt=PROMPT,
        inputs={"text": "a flat"},
        model_for=model_for,
        breaker=CircuitBreaker(),
        schema=Rooms,
        pool=pool,
    )
    assert first.outcome == "fallback"
    # The next job does not ask the rate-limited model again within the minute: it goes straight to the next.
    again = run_task(
        approved=APPROVED,
        job=JOB,
        prompt=PROMPT,
        inputs={"text": "a flat"},
        model_for=model_for,
        breaker=CircuitBreaker(),
        schema=Rooms,
        pool=pool,
    )
    assert again.outcome == "fallback" and len(groq.seen) == 1 and len(google.seen) == 2
    assert [c.provider for c in again.calls] == ["google-ai-studio"]


def test_calls_that_failed_count_for_more_than_calls_that_were_held_back():
    from designos_ai_worker.pool import Pool

    # Groq's allowance is used up for today; Google AI Studio is called and fails.
    pool = Pool(per_minute={"groq": 9, "google-ai-studio": 9}, take_daily=lambda provider: provider != "groq")
    groq, google = scripted("never asked"), scripted(ProviderError(500))
    model_for, _ = models(groq=groq, google_ai_studio=google)
    result = run_task(
        approved=APPROVED,
        job=JOB,
        prompt=PROMPT,
        inputs={"text": "a flat"},
        model_for=model_for,
        breaker=CircuitBreaker(),
        schema=Rooms,
        pool=pool,
    )
    assert (result.outcome, result.blocked) == ("final", "all_failed")
    assert groq.seen == [] and len(result.calls) == 1
