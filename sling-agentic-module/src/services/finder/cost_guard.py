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
        self._key = key or _day_key()

    def allow(self) -> bool:
        try:
            used = (self._get or _redis_get)(self._key)
            return int(used or 0) < self.budget
        except Exception:
            return True   # fail-open — a counter error must never break the app

    def record(self, tokens: int) -> None:
        try:
            (self._incr or _redis_incr)(self._key, int(tokens))
        except Exception:
            pass


def _redis_client():
    import redis
    return redis.Redis.from_url(os.environ.get("REDIS_URL", "redis://localhost:6379"))


def _redis_get(key):
    return _redis_client().get(key)


def _redis_incr(key, by):
    r = _redis_client()
    v = r.incrby(key, by)
    r.expire(key, 90000)   # ~25h so the daily key self-expires
    return v
