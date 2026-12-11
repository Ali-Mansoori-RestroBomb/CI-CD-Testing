"""Circuit breaker for external service calls.

Three states:
- CLOSED (normal): Requests flow through. Failures increment counter.
- OPEN (tripped): All requests fail immediately. After timeout → HALF_OPEN.
- HALF_OPEN (probing): Allow one request. Success → CLOSED. Fail → OPEN.

Each external service (LLM API, database, third-party API) gets its own
breaker instance via ``get_breaker(name)``.

What this file does:
    - ``CircuitBreaker`` class with state machine logic.
    - ``get_breaker()`` / ``get_all_breaker_statuses()`` — global registry.
    - ``guarded_ainvoke()`` — wraps LLM calls with circuit breaker protection.

Customization:
    - Adjust ``failure_threshold`` and ``recovery_timeout`` per service.
    - Wrap any async call with the circuit breaker pattern shown in
      ``guarded_ainvoke()``.

Example:
    breaker = get_breaker("payment_api", failure_threshold=3, recovery_timeout=30)
    if not breaker.allow_request():
        raise CircuitOpenError("payment_api", remaining_time)
    try:
        result = await call_payment_api(...)
        breaker.record_success()
    except Exception as e:
        breaker.record_failure(e)
        raise
"""

from __future__ import annotations

import time
from enum import Enum
from typing import Any

import structlog

log = structlog.get_logger()


class CircuitState(Enum):
    CLOSED = "closed"
    OPEN = "open"
    HALF_OPEN = "half_open"


class CircuitBreaker:
    """Per-service circuit breaker with failure threshold and recovery timeout."""

    def __init__(
        self,
        name: str,
        failure_threshold: int = 5,
        recovery_timeout: float = 60.0,
        half_open_max: int = 1,
    ):
        self.name = name
        self.failure_threshold = failure_threshold
        self.recovery_timeout = recovery_timeout
        self.half_open_max = half_open_max

        self._state = CircuitState.CLOSED
        self._failure_count = 0
        self._success_count = 0
        self._last_failure_time: float = 0
        self._half_open_calls = 0

    @property
    def state(self) -> CircuitState:
        """Get current state, auto-transitioning OPEN → HALF_OPEN after timeout."""
        if self._state == CircuitState.OPEN:
            if time.monotonic() - self._last_failure_time >= self.recovery_timeout:
                self._state = CircuitState.HALF_OPEN
                self._half_open_calls = 0
                log.info("circuit_half_open", service=self.name)
        return self._state

    def allow_request(self) -> bool:
        """Check if a request should be allowed through."""
        current = self.state
        if current == CircuitState.CLOSED:
            return True
        if current == CircuitState.HALF_OPEN:
            if self._half_open_calls < self.half_open_max:
                self._half_open_calls += 1
                return True
            return False
        return False

    def record_success(self) -> None:
        """Record a successful call."""
        if self._state == CircuitState.HALF_OPEN:
            self._state = CircuitState.CLOSED
            self._failure_count = 0
            self._success_count = 0
            log.info("circuit_closed", service=self.name)
        elif self._state == CircuitState.CLOSED:
            self._success_count += 1

    def record_failure(self, error: Exception | None = None) -> None:
        """Record a failed call."""
        self._failure_count += 1
        self._last_failure_time = time.monotonic()

        if self._state == CircuitState.HALF_OPEN:
            self._state = CircuitState.OPEN
            log.warning(
                "circuit_reopened", service=self.name,
                error=str(error) if error else None,
            )
        elif self._failure_count >= self.failure_threshold:
            self._state = CircuitState.OPEN
            log.warning(
                "circuit_opened",
                service=self.name,
                failures=self._failure_count,
                error=str(error) if error else None,
            )

    def reset(self) -> None:
        """Manually reset the circuit breaker."""
        self._state = CircuitState.CLOSED
        self._failure_count = 0
        self._success_count = 0
        log.info("circuit_reset", service=self.name)

    def get_status(self) -> dict[str, Any]:
        """Get circuit breaker status for monitoring."""
        return {
            "name": self.name,
            "state": self.state.value,
            "failure_count": self._failure_count,
            "failure_threshold": self.failure_threshold,
            "recovery_timeout": self.recovery_timeout,
        }


class CircuitOpenError(Exception):
    """Raised when a call is blocked by an open circuit breaker."""

    def __init__(self, service: str, recovery_in: float):
        self.service = service
        self.recovery_in = recovery_in
        super().__init__(
            f"Circuit breaker open for '{service}'. "
            f"Recovering in {recovery_in:.0f}s."
        )


# ── Global Circuit Breaker Registry ──


_breakers: dict[str, CircuitBreaker] = {}


def get_breaker(
    name: str,
    *,
    failure_threshold: int = 5,
    recovery_timeout: float = 60.0,
) -> CircuitBreaker:
    """Get or create a named circuit breaker."""
    if name not in _breakers:
        _breakers[name] = CircuitBreaker(
            name=name,
            failure_threshold=failure_threshold,
            recovery_timeout=recovery_timeout,
        )
    return _breakers[name]


def get_all_breaker_statuses() -> list[dict[str, Any]]:
    """Get status of all circuit breakers (for monitoring endpoint)."""
    return [b.get_status() for b in _breakers.values()]


# ── Guarded LLM Invocation ──


async def guarded_ainvoke(llm, messages, *, config=None, service: str = "llm"):
    """Invoke LLM with circuit breaker protection.

    If the circuit is open, raises CircuitOpenError immediately.
    On success, records success. On failure, records failure.
    """
    breaker = get_breaker(service, failure_threshold=5, recovery_timeout=60.0)

    if not breaker.allow_request():
        remaining = breaker.recovery_timeout - (
            time.monotonic() - breaker._last_failure_time
        )
        raise CircuitOpenError(service, max(0, remaining))

    try:
        result = await llm.ainvoke(messages, config=config)
        breaker.record_success()
        return result
    except CircuitOpenError:
        raise
    except Exception as e:
        breaker.record_failure(e)
        raise
