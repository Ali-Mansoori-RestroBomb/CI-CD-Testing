"""Answer cache for repeated read-lookups — exact-string first, then semantic (paraphrase) match.

In-memory, per brain process. Safe because: (1) only read-only lookups are cached (never
writes/advice), (2) the TTL is short, and (3) any confirmed write invalidates the restaurant's
entries. Exact match is instant; the semantic layer (free local embeddings) also catches
"aaj ka sales" vs "sales kitna hua aaj" so the hit rate is much higher.
"""

import re
import time

_CACHE: dict[str, tuple[float, dict, list | None]] = {}  # key -> (expires_at, payload, embedding)
DEFAULT_TTL = 60.0
_MAX_ENTRIES = 3000
SEMANTIC_THRESHOLD = 0.92  # cosine; high, so only genuine paraphrases hit


def _norm(question: str) -> str:
    q = re.sub(r"\s+", " ", (question or "").strip().lower())
    return re.sub(r"[?!.,\s]+$", "", q)


def _key(restaurant_id: str, question: str) -> str:
    return f"{restaurant_id}::{_norm(question)}"


def get_cached(restaurant_id: str, question: str) -> dict | None:
    """Exact-string hit (fast, no embedding)."""
    k = _key(restaurant_id, question)
    entry = _CACHE.get(k)
    if not entry:
        return None
    expires, payload, _ = entry
    if expires < time.time():
        _CACHE.pop(k, None)
        return None
    return payload


def get_semantic(restaurant_id: str, qvec: list[float] | None, threshold: float = SEMANTIC_THRESHOLD) -> dict | None:
    """Nearest cached answer for this restaurant by cosine ≥ threshold — catches paraphrases."""
    if not qvec:
        return None
    from src.agent.embeddings import cosine
    now = time.time()
    prefix = f"{restaurant_id}::"
    best, best_score = None, threshold
    for k, (expires, payload, vec) in list(_CACHE.items()):
        if not k.startswith(prefix):
            continue
        if expires < now:
            _CACHE.pop(k, None)
            continue
        s = cosine(qvec, vec)
        if s >= best_score:
            best, best_score = payload, s
    return best


def set_cached(restaurant_id: str, question: str, payload: dict,
               embedding: list[float] | None = None, ttl: float = DEFAULT_TTL) -> None:
    if len(_CACHE) >= _MAX_ENTRIES:
        _CACHE.clear()
    _CACHE[_key(restaurant_id, question)] = (time.time() + ttl, payload, embedding)


def invalidate_restaurant(restaurant_id: str) -> None:
    prefix = f"{restaurant_id}::"
    for k in [k for k in _CACHE if k.startswith(prefix)]:
        _CACHE.pop(k, None)
