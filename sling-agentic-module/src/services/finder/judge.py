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

_DIGEST_FIELDS = ("score", "distance_km", "tags", "rating", "reviews",
                  "price_tier")


def build_digest(intent: dict, candidates: list[dict]) -> dict:
    """Compact, injection-safe judge input: the diner intent + per-candidate
    whitelisted evidence fields, keyed by a 1-based `id` (NOT the slug —
    50-char slugs blew the output token budget and slowed the verdict; ids
    keep the reply ~30 tokens). Anything not in _DIGEST_FIELDS never reaches
    the model."""
    return {
        "intent": intent,
        "candidates": [
            {"id": i + 1, **{k: c.get(k) for k in _DIGEST_FIELDS}}
            for i, c in enumerate(candidates)
        ],
    }


def _as_id(x) -> int | None:
    try:
        return int(x)
    except (TypeError, ValueError):
        return None


def validate_verdict(v, candidates: list[dict]) -> bool:
    """A verdict must use every candidate id (1..N) exactly once, pick the
    hero from the set, and carry a reasons dict. Anything else is rejected
    and the deterministic order stands. Ids arrive as ints or strings (JSON
    object keys are strings) — both accepted."""
    if not isinstance(v, dict):
        return False
    want = set(range(1, len(candidates) + 1))
    order = v.get("order")
    if not isinstance(order, list):
        return False
    ids = [_as_id(x) for x in order]
    return (
        None not in ids
        and set(ids) == want
        and len(ids) == len(want)
        and _as_id(v.get("hero")) in want
        and isinstance(v.get("reasons"), dict)
    )


def _key(digest: dict) -> tuple:
    h = hashlib.sha256(
        json.dumps(digest, sort_keys=True, default=str).encode()
    ).hexdigest()
    return (h, date.today().isoformat())


def cached_verdict(intent: dict, candidates: list[dict]):
    """Cache-only lookup — no LLM call, ~0ms. The background mode's read path."""
    if not candidates:
        return None
    return _CACHE.get(_key(build_digest(intent, candidates)))


async def warm_judge(intent: dict, candidates: list[dict]) -> None:
    """Background cache-warmer (JUDGE_MODE=background): run the full judge with
    a generous deadline OFF the request path and store the verdict so the NEXT
    identical ask (day cache; query traffic is Zipfian) gets the judged order
    instantly. Nobody ever waits on the model. Never raises."""
    try:
        await judge_rerank(intent, candidates, deadline_s=8.0)
    except Exception:
        pass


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
