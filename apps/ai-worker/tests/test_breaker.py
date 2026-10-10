from designos_ai_worker.breaker import CircuitBreaker


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_opens_after_five_failures_in_a_minute_and_tries_once_after_five_minutes():
    clock = Clock()
    breaker = CircuitBreaker(clock)
    for _ in range(4):
        breaker.failed("groq:m")
        clock.now += 5
    assert breaker.allows("groq:m") and not breaker.is_open("groq:m")
    breaker.failed("groq:m")
    assert breaker.is_open("groq:m") and not breaker.allows("groq:m")
    # Another model is not touched by it.
    assert breaker.allows("groq:other")
    clock.now += 299
    assert not breaker.allows("groq:m")
    clock.now += 2
    # One call is let through to try; a second asks in vain while the first is out.
    assert breaker.allows("groq:m")
    assert not breaker.allows("groq:m")
    breaker.succeeded("groq:m")
    assert breaker.allows("groq:m") and not breaker.is_open("groq:m")


def test_a_failed_try_starts_the_pause_again_and_old_failures_are_forgotten():
    clock = Clock()
    breaker = CircuitBreaker(clock)
    for _ in range(5):
        breaker.failed("k")
    clock.now += 301
    assert breaker.allows("k")
    breaker.failed("k")
    assert not breaker.allows("k")
    clock.now += 301
    assert breaker.allows("k")
    # Failures spread over more than a minute do not open it.
    slow = CircuitBreaker(clock)
    for _ in range(8):
        slow.failed("s")
        clock.now += 20
    assert slow.allows("s") and not slow.is_open("s")
    # The default clock is the machine's own.
    assert CircuitBreaker().allows("anything")
