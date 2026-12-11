"""In-memory sliding-window rate limiter for LLM calls.

This module provides a simple, per-key rate limiter that tracks call
timestamps in a sliding 1-hour window. It is suitable for single-process
deployments; for multi-worker setups, swap to a Redis-backed implementation.

What this file does:
    - RateLimiter: Sliding window counter per key (user ID, API key, etc.).
    - ai_rate_limiter: Pre-configured singleton for convenience.

What to customize:
    - Change max_per_hour default to match your quota.
    - Replace the in-memory dict with Redis for distributed rate limiting.
    - Adjust the window size (currently 3600s) if you need per-minute limits.

Example:
    limiter = RateLimiter(max_per_hour=100)

    if limiter.check("user_123"):
        limiter.record("user_123")
        response = await provider.generate(...)
    else:
        remaining = limiter.remaining("user_123")
        raise RateLimitExceeded(f"0 of {limiter._max} calls remaining")
"""

from __future__ import annotations

import os
import time
from collections import defaultdict

# Default rate limit. Override via environment variable.
_DEFAULT_RATE_LIMIT = int(os.getenv("LLM_RATE_LIMIT_PER_HOUR", "60"))


class RateLimiter:
    """Sliding window rate limiter per key.

    Uses an in-memory list of timestamps. Good enough for single-process;
    for multi-worker, swap to Redis ZRANGEBYSCORE.
    """

    def __init__(self, max_per_hour: int | None = None):
        self._max = max_per_hour or _DEFAULT_RATE_LIMIT
        self._windows: dict[str, list[float]] = defaultdict(list)

    def _cleanup(self, key: str) -> None:
        """Remove timestamps older than 1 hour."""
        cutoff = time.monotonic() - 3600
        self._windows[key] = [t for t in self._windows[key] if t > cutoff]

    def check(self, key: str) -> bool:
        """Return True if the key has remaining quota, False if rate limited."""
        self._cleanup(key)
        return len(self._windows[key]) < self._max

    def record(self, key: str) -> None:
        """Record a new call for the given key."""
        self._cleanup(key)
        self._windows[key].append(time.monotonic())

    def remaining(self, key: str) -> int:
        """Return how many calls are left in the current window."""
        self._cleanup(key)
        return max(0, self._max - len(self._windows[key]))

    def reset(self, key: str) -> None:
        """Reset rate limit for a key (e.g., after manual override)."""
        self._windows.pop(key, None)


# Singleton instance for convenience. Import and use directly:
#   from src.llm.rate_limiter import ai_rate_limiter
ai_rate_limiter = RateLimiter()
