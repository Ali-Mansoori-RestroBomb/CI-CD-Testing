"""IP-independent global daily LLM token ceiling for the finder. Over budget →
allow() returns False → caller degrades to the deterministic rules parser (never
a hard outage). Redis-backed in prod (shared across workers); the in-memory
limiter elsewhere is per-process and useless at scale. _incr/_get are injectable
for tests."""
import os
from datetime import datetime, timezone

DAILY = int(os.environ.get("FINDER_DAILY_LLM_TOKENS", "2000000"))   # generous, env-tunable


def _day_key() -> str:
    return "finder:llm:tokens:" + datetime.now(timezone.utc).strftime("%Y%m%d")


class CostGuard:
    def __init__(self, daily_token_budget=DAILY, _incr=None, _get=None, key=None):
        self.budget = daily_token_budget
        self._incr = _incr
        self._get = _get
        # Fix 1: store as override only; key is resolved dynamically so midnight
        # rollovers are picked up without restarting the worker.
        self._key_override = key

    def _key(self) -> str:
        """Return today's Redis key, evaluated on every call (Fix 1)."""
        return self._key_override or _day_key()

    def allow(self) -> bool:
        try:
            used = (self._get or _redis_get)(self._key())
            return int(used or 0) < self.budget
        except Exception:
            return True   # fail-open — a counter error must never break the app

    def record(self, tokens: int) -> None:
        try:
            (self._incr or _redis_incr)(self._key(), int(tokens))
        except Exception:
            pass


# Fix 2: module-level singleton; redis-py clients are connection-pooled +
# thread-safe so a single instance is correct and avoids one new TCP connection
# per allow()/record() call.
_redis = None


def _redis_client():
    global _redis
    if _redis is None:
        import redis
        _redis = redis.Redis.from_url(os.environ.get("REDIS_URL", "redis://localhost:6379"))
    return _redis


def _redis_get(key):
    return _redis_client().get(key)


def _redis_incr(key, by):
    # Fix 3: pipeline makes incrby+expire atomic — a crash between the two
    # previously left keys with no TTL, pinning the budget counter forever.
    r = _redis_client()
    pipe = r.pipeline()
    pipe.incrby(key, by)
    pipe.expire(key, 90000)   # ~25h so the daily key self-expires
    res = pipe.execute()
    return res[0]
