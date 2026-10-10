from designos_ai_worker.allowlist import Step
from designos_ai_worker.pool import Pool

A = Step("groq", "model-a")
B = Step("groq", "model-b")
G = Step("google-ai-studio", "model-g")


class Time:
    """A clock that only moves when somebody sleeps or the test says so."""

    def __init__(self) -> None:
        self.now = 1000.0
        self.slept: list[float] = []

    def clock(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)
        self.now += seconds


def pool_with(time: Time, per_minute=None, daily=None):
    taken: list[str] = []

    def take(provider: str) -> bool:
        taken.append(provider)
        return daily is None or taken.count(provider) <= daily

    pool = Pool(
        per_minute=per_minute or {"groq": 2, "google-ai-studio": 2},
        take_daily=take,
        clock=time.clock,
        sleep=time.sleep,
    )
    return pool, taken


def test_lets_calls_through_while_there_is_room_and_counts_each_against_the_day():
    time = Time()
    pool, taken = pool_with(time)
    assert pool.enter(A) is None and pool.enter(G) is None
    assert taken == ["groq", "google-ai-studio"] and time.slept == []


def test_waits_for_room_in_the_minute_instead_of_refusing():
    time = Time()
    pool, taken = pool_with(time)
    assert pool.enter(A) is None
    time.now += 10
    assert pool.enter(B) is None  # the same provider's minute, whichever model
    time.now += 5
    # Two calls in the last minute already: the third waits until the first is a minute old.
    assert pool.enter(A) is None
    assert time.slept == [45.0]
    assert taken == ["groq", "groq", "groq"]
    # The other provider has its own minute.
    assert pool.enter(G) is None and time.slept == [45.0]


def test_does_not_call_when_the_day_s_allowance_is_used_up():
    time = Time()
    pool, taken = pool_with(time, daily=1)
    assert pool.enter(A) is None
    assert pool.enter(B) == "pool_used"
    # Nothing was counted against the minute for a call that was not made.
    time.now += 1
    assert pool.enter(A) == "pool_used" and time.slept == []


def test_a_provider_that_takes_no_calls_is_never_asked():
    time = Time()
    pool, taken = pool_with(time, per_minute={"groq": 0})
    assert pool.enter(A) == "pool_used"
    assert pool.enter(G) == "pool_used"  # not named at all
    assert taken == []


def test_a_rate_limited_model_is_left_alone_for_a_minute_then_tried_once():
    # PRD 12.4: no storm of calls at a provider that says "too many".
    time = Time()
    pool, taken = pool_with(time, per_minute={"groq": 100})
    pool.rate_limited(A)
    for _ in range(5):
        time.now += 10
        assert pool.enter(A) == "rate_limited"
    # Another model of the same provider has its own limit there, and is not held back.
    assert pool.enter(B) is None
    time.now += 15
    assert pool.enter(A) is None  # the one call that tries again
    pool.rate_limited(A)  # it was refused again
    assert pool.enter(A) == "rate_limited"
    assert taken == ["groq", "groq"]
