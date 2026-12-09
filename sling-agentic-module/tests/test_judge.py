"""Judge core (spec §3.6): strict contract, deadline race, day cache.
The judge may only reorder the gated top-K and pick the hero — never
resurrect, never add. Late/invalid/down -> None (deterministic ships)."""
import asyncio

from src.services.finder.judge import (
    judge_rerank, build_digest, validate_verdict, _CACHE,
)

CANDS = [
    {"slug": s, "score": 1.0 - i * 0.05, "distance_km": 1.0, "tags": ["sushi"],
     "rating": 4.4, "reviews": 100, "price_tier": 2}
    for i, s in enumerate(["a", "b", "c", "d"])
]
# id contract: candidates are 1..4 in the digest; slugs never reach the model.


def setup_function(_fn):
    _CACHE.clear()


def test_digest_is_id_keyed_and_slug_free():
    d = build_digest({"intent": "sushi"}, CANDS)
    assert "review_text" not in str(d).lower()
    assert "slug" not in str(d)            # token-lean id contract
    assert [c["id"] for c in d["candidates"]] == [1, 2, 3, 4]
    assert set(d["candidates"][0].keys()) <= {
        "id", "score", "distance_km", "tags", "rating", "reviews", "price_tier",
    }


def test_valid_verdict_reorders_within_set():
    v = {"order": [2, 1, 3, 4], "hero": 2, "reasons": {"2": "closest fit"}}
    assert validate_verdict(v, CANDS) is True
    # string ids (JSON keys) accepted too
    v2 = {"order": ["2", "1", "3", "4"], "hero": "2", "reasons": {}}
    assert validate_verdict(v2, CANDS) is True


def test_verdict_with_foreign_id_rejected():
    v = {"order": [9, 1, 2, 3], "hero": 9, "reasons": {}}
    assert validate_verdict(v, CANDS) is False


def test_verdict_missing_id_rejected():
    v = {"order": [1, 2, 3], "hero": 1, "reasons": {}}  # 4 dropped
    assert validate_verdict(v, CANDS) is False


def test_late_llm_means_deterministic():
    async def slow_llm(_digest):
        await asyncio.sleep(2)
        return {"order": [4, 3, 2, 1], "hero": 4, "reasons": {}}
    out = asyncio.run(judge_rerank({"intent": "x"}, CANDS, call_llm=slow_llm,
                                   deadline_s=0.05))
    assert out is None


def test_invalid_means_deterministic():
    async def bad_llm(_digest):
        return None
    out = asyncio.run(judge_rerank({"intent": "x"}, CANDS, call_llm=bad_llm,
                                   deadline_s=1.0))
    assert out is None


def test_raising_llm_means_deterministic():
    async def dead_llm(_digest):
        raise RuntimeError("provider down")
    out = asyncio.run(judge_rerank({"intent": "x"}, CANDS, call_llm=dead_llm,
                                   deadline_s=1.0))
    assert out is None


def test_valid_verdict_returned_and_cached():
    calls = {"n": 0}

    async def good_llm(_digest):
        calls["n"] += 1
        return {"order": [2, 1, 3, 4], "hero": 2, "reasons": {"2": "fit"}}

    out1 = asyncio.run(judge_rerank({"intent": "x"}, CANDS, call_llm=good_llm,
                                    deadline_s=1.0))
    out2 = asyncio.run(judge_rerank({"intent": "x"}, CANDS, call_llm=good_llm,
                                    deadline_s=1.0))
    assert out1 == out2 and out1["hero"] == 2
    assert calls["n"] == 1   # second call served from the day cache


def test_parse_verdict_text_rejects_prose_accepts_json():
    from src.services.finder.judge_llm import _parse_verdict
    assert _parse_verdict("Sorry, I think B is best!") is None
    assert _parse_verdict('{"order": [2, 1], "hero": 2, "reasons": {}}') == {
        "order": [2, 1], "hero": 2, "reasons": {},
    }
    # tolerate a fenced block (models love fences)
    assert _parse_verdict('```json\n{"order": [1], "hero": 1, "reasons": {}}\n```') is not None


def test_background_mode_cache_warmer():
    # cache miss -> cached_verdict None; warm_judge fills it; next lookup hits.
    from src.services.finder.judge import cached_verdict, warm_judge

    async def good_llm(_digest):
        return {"order": [1, 2, 3, 4], "hero": 1, "reasons": {"1": "fit"}}

    intent = {"raw": "bg"}
    assert cached_verdict(intent, CANDS) is None
    # warm via judge_rerank's injectable seam (warm_judge uses the real model;
    # emulate its effect through the same cache)
    asyncio.run(judge_rerank(intent, CANDS, call_llm=good_llm, deadline_s=1.0))
    v = cached_verdict(intent, CANDS)
    assert v and v["hero"] == 1


def test_warm_judge_never_raises():
    async def dead(_d):
        raise RuntimeError("down")
    # monkeypatch-free: warm_judge calls the real model path, but with empty
    # candidates judge_rerank returns None before any call — must not raise.
    from src.services.finder.judge import warm_judge
    asyncio.run(warm_judge({"raw": "x"}, []))
