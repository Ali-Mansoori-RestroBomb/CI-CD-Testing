"""Short-TTL answer cache for pure read-lookups — dedupes repeated identical questions.

In-memory, per brain process. Safe because: (1) only read-only lookups are cached (never
writes/advice), (2) the TTL is short, and (3) any confirmed write invalidates the restaurant's
entries. Asking "aaj ka sales" five times in a minute → one LLM call, four instant replays.
"""

import re
import time

_CACHE: dict[str, tuple[float, dict]] = {}
DEFAULT_TTL = 60.0
_MAX_ENTRIES = 3000


def _norm(question: str) -> str:
    q = re.sub(r"\s+", " ", (question or "").strip().lower())
    return re.sub(r"[?!.,\s]+$", "", q)


def _key(restaurant_id: str, question: str) -> str:
    return f"{restaurant_id}::{_norm(question)}"


def get_cached(restaurant_id: str, question: str) -> dict | None:
    k = _key(restaurant_id, question)
    entry = _CACHE.get(k)
    if not entry:
        return None
    expires, payload = entry
    if expires < time.time():
        _CACHE.pop(k, None)
        return None
    return payload


def set_cached(restaurant_id: str, question: str, payload: dict, ttl: float = DEFAULT_TTL) -> None:
    if len(_CACHE) >= _MAX_ENTRIES:
        _CACHE.clear()
    _CACHE[_key(restaurant_id, question)] = (time.time() + ttl, payload)


def invalidate_restaurant(restaurant_id: str) -> None:
    prefix = f"{restaurant_id}::"
    for k in [k for k in _CACHE if k.startswith(prefix)]:
        _CACHE.pop(k, None)
