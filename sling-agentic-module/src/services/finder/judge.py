"""LLM judge with a stopwatch (spec §3.6). May only reorder the gated top-K
and pick the hero; never resurrects, never crosses tiers (it only ever sees
one tier's list). Late / invalid / provider-down -> None and the
deterministic order ships unchanged — that is how the <1s budget is a
guarantee, not an average.

The digest carries our DERIVED evidence only (tags, score factors, distance,
price) — never raw review text, so review-text prompt injection cannot reach
the judge."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
from datetime import date

# Deploy knob: how long the judge may run before the deterministic order ships.
# 0.6s holds the <1s budget; raise (e.g. 1.5) if the judge should land more
# often at the cost of tail latency. Cold provider calls run ~2-3s, so prod
# hit-rate depends on connection warmth + the day cache.
DEADLINE_S = float(os.environ.get("JUDGE_DEADLINE_S", "0.6"))

# In-process day cache: same intent + same candidate set + same day -> same
# verdict. Keeps repeat queries free and answers reproducible within a day
# (rotation is likewise day-seeded). Server-lifetime dict; restarts clear it.
_CACHE: dict = {}

_DIGEST_FIELDS = ("slug", "score", "distance_km", "tags", "rating", "reviews",
                  "price_tier")


def build_digest(intent: dict, candidates: list[dict]) -> dict:
    """Compact, injection-safe judge input: the diner intent + per-candidate
    whitelisted evidence fields. Anything not in _DIGEST_FIELDS never reaches
    the model."""
    return {
        "intent": intent,
        "candidates": [{k: c.get(k) for k in _DIGEST_FIELDS} for c in candidates],
    }


def validate_verdict(v, candidates: list[dict]) -> bool:
    """A verdict must use every candidate slug exactly once, pick the hero
    from the set, and carry a reasons dict. Anything else is rejected and the
    deterministic order stands."""
    if not isinstance(v, dict):
        return False
    slugs = {c["slug"] for c in candidates}
    order = v.get("order")
    return (
        isinstance(order, list)
        and set(order) == slugs
        and len(order) == len(slugs)
        and v.get("hero") in slugs
        and isinstance(v.get("reasons"), dict)
    )


def _key(digest: dict) -> tuple:
    h = hashlib.sha256(
        json.dumps(digest, sort_keys=True, default=str).encode()
    ).hexdigest()
    return (h, date.today().isoformat())


async def judge_rerank(intent: dict, candidates: list[dict], *, call_llm=None,
                       deadline_s: float = DEADLINE_S):
    """Return a validated verdict dict or None (deterministic order stands).

    call_llm: async digest -> verdict dict | None. Injectable for tests;
    defaults to the real judge model call."""
    if not candidates:
        return None
    digest = build_digest(intent, candidates)
    k = _key(digest)
    if k in _CACHE:
        return _CACHE[k]
    if call_llm is None:
        from src.services.finder.judge_llm import call_judge_llm as call_llm
    try:
        v = await asyncio.wait_for(call_llm(digest), timeout=deadline_s)
    except Exception:
        return None
    if not validate_verdict(v, candidates):
        return None
    _CACHE[k] = v
    return v
