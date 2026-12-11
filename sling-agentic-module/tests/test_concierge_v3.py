"""Concierge v3 (spec §6): LLM-first turn routing with the session ledger.
Fake-LLM seams only — no network, no DB."""
import asyncio

from src.services.finder.concierge import (
    route_turn_v3, detect_register, _v3_validate, _v3_rules_fallback,
)

RAIL = {"rail": [{"slug": "a", "name": "Mandala Pot"},
                 {"slug": "b", "name": "Bang Tan Shefs"}]}


def test_pick_question_answers_without_clarify():
    async def fake_llm(_prompt):
        return {"act": "answer_about_place", "slug": "a",
                "text": "Mandala Pot is the only real sushi kitchen there — 4.4 across 66 reviews."}
    out = asyncio.run(route_turn_v3("why this?", ledger=RAIL, call_llm=fake_llm))
    assert out["act"] == "answer_about_place" and out["slug"] == "a"
    assert "vibe" not in (out["text"] or "").lower()


def test_answer_with_foreign_slug_rejected_falls_back():
    async def hallucinating_llm(_prompt):
        return {"act": "answer_about_place", "slug": "not-in-rail", "text": "made up"}
    out = asyncio.run(route_turn_v3("why this?", ledger=RAIL, call_llm=hallucinating_llm))
    # validation rejects the foreign slug; rules fallback answers about a REAL
    # rail slug (text=None -> caller grounds from the catalog doc)
    assert out["act"] == "answer_about_place" and out["slug"] in ("a", "b")
    assert out.get("text") is None


def test_search_act_delegates_to_pipeline():
    async def fake_llm(_prompt):
        return {"act": "search", "query": "sushi", "area": "Mira Road"}
    out = asyncio.run(route_turn_v3("sushi mira road me", ledger={}, call_llm=fake_llm))
    assert out["act"] == "search" and out["area"] == "Mira Road"


def test_llm_down_falls_back_to_rules():
    async def dead_llm(_prompt):
        raise RuntimeError("provider down")
    out = asyncio.run(route_turn_v3("sushi in bandra", ledger={}, call_llm=dead_llm))
    assert out["act"] == "search"           # rules fallback: never a dead turn
    out2 = asyncio.run(route_turn_v3("2nd wala kaisa hai", ledger=RAIL, call_llm=dead_llm))
    assert out2["act"] == "answer_about_place" and out2["slug"] == "b"


def test_register_detection_and_attached():
    assert detect_register("sasta pizza aas-paas dikha na yaar") == "hinglish"
    assert detect_register("show me cheap pizza nearby") == "english"

    async def dead_llm(_prompt):
        raise RuntimeError("down")
    out = asyncio.run(route_turn_v3("sasta sushi dikha", ledger={}, call_llm=dead_llm))
    assert out["register"] == "hinglish"


def test_validate_rejects_garbage():
    assert _v3_validate(None, {}) is None
    assert _v3_validate({"act": "rule_the_world"}, {}) is None
    assert _v3_validate({"act": "search", "query": " "}, {}) is None
    assert _v3_validate({"act": "chat", "text": "hey!"}, {}) == {"act": "chat", "text": "hey!"}
