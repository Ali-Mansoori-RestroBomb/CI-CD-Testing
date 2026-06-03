"""Fix 1 + Fix 2 + Fix 3: Verify the correct strip behaviour:
  - query_struct is always absent from /recommend responses (internal LLM parse)
  - relaxed IS present (user-facing transparency banner)
  - near_miss IS present (user-facing honourable mentions)
  - near_miss entries have NO 'score' field (internal ranking float stripped)
  - concierge card payload matches same rules (Fix 2)
  - X-Finder-No-LLM: 1 header passes no_llm=True through to recommend_svc (Fix 3)
  - concierge status event does not leak the model name
"""
from unittest.mock import AsyncMock, patch, call

import pytest
from fastapi.testclient import TestClient

from src.app import app
from src.models.finder import (
    NearMissCandidate,
    RecommendResponse,
    RestaurantOut,
    StructuredQuery,
)
from src.services.finder.response_utils import public_recommend_dict


def _fake_response(*, with_near_miss: bool = False, with_relaxed: bool = True, value_intent: bool = False) -> RecommendResponse:
    pick = RestaurantOut(
        slug="s1", name="R1", area="Bandra", cuisines=["Indian"], priceBand="mid"
    )
    near_miss = []
    if with_near_miss:
        near_miss = [
            NearMissCandidate(
                slug="nm1", name="NM1", area="Andheri",
                would_match_if="budget ≤ ₹1500",
                score=0.82,  # this internal score must be stripped
            )
        ]
    return RecommendResponse(
        pick=pick,
        backups=[],
        why="great biryani",
        confidence="public-only",
        recId=42,
        no_match=None,
        alternatives=[],
        query_struct=StructuredQuery(raw="biryani in bandra", value_intent=value_intent),
        near_miss=near_miss,
        relaxed=["budget +50%"] if with_relaxed else [],
    )


# ── Fix 1: route strip ────────────────────────────────────────────────────────

def test_recommend_response_omits_query_struct():
    """query_struct must be absent from the serialised HTTP body (internal LLM parse)."""
    client = TestClient(app)
    with patch(
        "src.routes.finder.recommend_svc",
        new=AsyncMock(return_value=_fake_response()),
    ):
        resp = client.post(
            "/finder/recommend",
            json={"rawQuery": "biryani in bandra"},
            headers={"X-Finder-Device-Id": "d1"},
        )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert "query_struct" not in body, "query_struct must be stripped from response"


def test_recommend_response_keeps_relaxed():
    """relaxed must be PRESENT in the response (transparency banner)."""
    client = TestClient(app)
    with patch(
        "src.routes.finder.recommend_svc",
        new=AsyncMock(return_value=_fake_response(with_relaxed=True)),
    ):
        resp = client.post(
            "/finder/recommend",
            json={"rawQuery": "biryani in bandra"},
            headers={"X-Finder-Device-Id": "d1"},
        )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert "relaxed" in body, "relaxed must be present (user-facing transparency)"
    assert body["relaxed"] == ["budget +50%"]


def test_recommend_response_keeps_near_miss():
    """near_miss must be PRESENT in the response (honourable mentions)."""
    client = TestClient(app)
    with patch(
        "src.routes.finder.recommend_svc",
        new=AsyncMock(return_value=_fake_response(with_near_miss=True)),
    ):
        resp = client.post(
            "/finder/recommend",
            json={"rawQuery": "biryani in bandra"},
            headers={"X-Finder-Device-Id": "d1"},
        )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert "near_miss" in body, "near_miss must be present (user-facing honourable mentions)"
    assert len(body["near_miss"]) == 1
    assert body["near_miss"][0]["slug"] == "nm1"


def test_recommend_response_near_miss_has_no_score():
    """near_miss entries must NOT contain the internal 'score' field."""
    client = TestClient(app)
    with patch(
        "src.routes.finder.recommend_svc",
        new=AsyncMock(return_value=_fake_response(with_near_miss=True)),
    ):
        resp = client.post(
            "/finder/recommend",
            json={"rawQuery": "biryani in bandra"},
            headers={"X-Finder-Device-Id": "d1"},
        )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    nm = body["near_miss"]
    assert nm, "expected near_miss entries"
    for entry in nm:
        assert "score" not in entry, (
            f"near_miss entry must not expose internal score; got: {entry}"
        )
    # User-facing fields must still be present
    assert nm[0]["would_match_if"] == "budget ≤ ₹1500"


def test_recommend_response_retains_public_fields():
    """Public fields must still be present after stripping."""
    client = TestClient(app)
    with patch(
        "src.routes.finder.recommend_svc",
        new=AsyncMock(return_value=_fake_response()),
    ):
        resp = client.post(
            "/finder/recommend",
            json={"rawQuery": "biryani in bandra"},
            headers={"X-Finder-Device-Id": "d1"},
        )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["pick"]["slug"] == "s1"
    assert body["why"] == "great biryani"
    assert body["confidence"] == "public-only"
    assert body["recId"] == 42
    assert body["backups"] == []
    assert body["alternatives"] == []


# ── Fix 2: shared helper public_recommend_dict ────────────────────────────────

def test_public_recommend_dict_strips_query_struct():
    resp = _fake_response(with_near_miss=True, with_relaxed=True)
    d = public_recommend_dict(resp)
    assert "query_struct" not in d
    assert "relaxed" in d
    assert "near_miss" in d


def test_public_recommend_dict_strips_near_miss_score():
    resp = _fake_response(with_near_miss=True)
    d = public_recommend_dict(resp)
    for entry in d["near_miss"]:
        assert "score" not in entry, f"score must be stripped from near_miss: {entry}"
    assert d["near_miss"][0]["slug"] == "nm1"
    assert d["near_miss"][0]["would_match_if"] == "budget ≤ ₹1500"


def test_public_recommend_dict_tolerates_empty_near_miss():
    resp = _fake_response(with_near_miss=False)
    d = public_recommend_dict(resp)
    assert d["near_miss"] == []


# ── Best Value (2026-06-03): valueIntent flag surfaced for the 🪙 badge ────────

def test_public_recommend_dict_includes_value_intent_when_set():
    """valueIntent must be True when the query had value_intent (paisa-vasool)."""
    resp = _fake_response(value_intent=True)
    d = public_recommend_dict(resp)
    assert d["valueIntent"] is True
    # query_struct itself is still stripped
    assert "query_struct" not in d


def test_public_recommend_dict_value_intent_false_by_default():
    """valueIntent must default to False (and be present) for non-value queries."""
    resp = _fake_response(value_intent=False)
    d = public_recommend_dict(resp)
    assert d["valueIntent"] is False


# ── Fix 2: concierge card uses the same helper ────────────────────────────────

def test_concierge_card_strips_query_struct_and_near_miss_score():
    """Concierge card payload must not contain query_struct or near_miss scores."""
    import asyncio, json
    from src.services.finder.concierge import run_concierge
    from src.models.finder import NearMissCandidate

    fake_resp = _fake_response(with_near_miss=True, with_relaxed=True)

    async def _collect():
        events = []
        async for chunk in run_concierge(
            message="biryani in bandra",
            history=[],
            context={"area": "Bandra"},
            device_id="d1",
            session_id=None,
        ):
            events.append(chunk)
        return events

    from langchain_core.messages import AIMessage, ToolCall
    tool_call = {"name": "find_restaurants", "args": {"query": "biryani in bandra"}, "id": "c1"}

    with patch("src.services.finder.concierge.build_concierge_llm") as mock_llm, \
         patch("src.services.finder.concierge._cost_guard") as mock_guard, \
         patch("src.services.finder.concierge.find_restaurants") as mock_fr:

        mock_guard.allow.return_value = True

        # First LLM turn: tool call to find_restaurants
        ai_resp1 = AsyncMock()
        ai_resp1.tool_calls = [tool_call]
        ai_resp1.content = ""
        ai_resp1.usage_metadata = None

        # Second turn: terminal (no more tool calls)
        ai_resp2 = AsyncMock()
        ai_resp2.tool_calls = []
        ai_resp2.content = "Try R1 in Bandra — great biryani."
        ai_resp2.usage_metadata = None

        bound = AsyncMock()
        bound.ainvoke = AsyncMock(side_effect=[ai_resp1, ai_resp2])
        mock_llm.return_value.bind_tools.return_value = bound

        # find_restaurants returns (summary, full_public_dict)
        full_public = public_recommend_dict(fake_resp)
        mock_fr.return_value = ({"pick": {"slug": "s1"}}, full_public)

        loop = asyncio.new_event_loop()
        try:
            events = loop.run_until_complete(_collect())
        finally:
            loop.close()

    card_events = [e for e in events if e.event == "card"]
    assert card_events, "expected at least one card SSE event from concierge"

    for ev in card_events:
        payload = json.loads(ev.data)
        assert "query_struct" not in payload, (
            f"concierge card must not contain query_struct; got keys: {list(payload.keys())}"
        )
        for nm_entry in payload.get("near_miss") or []:
            assert "score" not in nm_entry, (
                f"concierge card near_miss must not expose score; got: {nm_entry}"
            )


# ── Fix 3: X-Finder-No-LLM header ─────────────────────────────────────────────

def test_no_llm_header_passes_no_llm_true_to_recommend_svc():
    """X-Finder-No-LLM: 1 must cause recommend_svc to be called with no_llm=True."""
    client = TestClient(app)
    mock_svc = AsyncMock(return_value=_fake_response())
    with patch("src.routes.finder.recommend_svc", new=mock_svc):
        resp = client.post(
            "/finder/recommend",
            json={"rawQuery": "biryani in bandra"},
            headers={"X-Finder-Device-Id": "d1", "X-Finder-No-LLM": "1"},
        )
    assert resp.status_code == 200, resp.text
    # Verify the svc was called with no_llm=True
    mock_svc.assert_called_once()
    _, call_kwargs = mock_svc.call_args
    assert call_kwargs.get("no_llm") is True, (
        f"recommend_svc must receive no_llm=True when X-Finder-No-LLM: 1; kwargs={call_kwargs}"
    )


def test_no_llm_header_absent_passes_no_llm_false():
    """Without X-Finder-No-LLM header, recommend_svc must be called with no_llm=False."""
    client = TestClient(app)
    mock_svc = AsyncMock(return_value=_fake_response())
    with patch("src.routes.finder.recommend_svc", new=mock_svc):
        resp = client.post(
            "/finder/recommend",
            json={"rawQuery": "biryani in bandra"},
            headers={"X-Finder-Device-Id": "d1"},
        )
    assert resp.status_code == 200, resp.text
    mock_svc.assert_called_once()
    _, call_kwargs = mock_svc.call_args
    assert call_kwargs.get("no_llm") is False


def test_understand_no_llm_skips_llm_call():
    """understand(no_llm=True) must skip the LLM and return a rules-only parse."""
    from src.services.finder.query_understanding import understand

    llm_called = []

    def fake_complete(sys, raw, max_tokens=600):
        llm_called.append(raw)
        return '{"mood": [], "cuisine": [], "budget_band": "mid"}'

    with patch("src.services.finder.query_understanding._cost_guard") as mock_guard, \
         patch("src.services.finder.llm_client.complete", side_effect=fake_complete):
        mock_guard.allow.return_value = True  # cost guard would allow if asked

        import os
        import src.services.finder.query_understanding as qu_mod
        original_mode = qu_mod._LLM_PARSE_MODE
        qu_mod._LLM_PARSE_MODE = "always"  # ensure LLM would normally be called
        try:
            # Clear the lru_cache so we get a fresh call
            qu_mod._understand_cached.cache_clear()
            result = understand("biryani in bandra", no_llm=True)
        finally:
            qu_mod._LLM_PARSE_MODE = original_mode
            qu_mod._understand_cached.cache_clear()

    assert not llm_called, (
        "understand(no_llm=True) must not invoke the LLM; "
        f"LLM was called with: {llm_called}"
    )
    # Should still parse correctly via rules
    assert result.area and "bandra" in result.area.lower()


# ── Legacy: concierge status event must not leak model name ───────────────────

def test_concierge_status_event_omits_model():
    """The concierge initial 'thinking' status SSE event must not contain
    the model name — it's an internal implementation detail."""
    import asyncio
    import json
    from src.services.finder.concierge import run_concierge

    async def _collect():
        events = []
        async for chunk in run_concierge(
            message="test",
            history=[],
            context={},
            device_id="d1",
            session_id=None,
        ):
            events.append(chunk)
        return events

    with patch("src.services.finder.concierge.build_concierge_llm") as mock_llm, \
         patch("src.services.finder.concierge._cost_guard") as mock_guard:
        mock_guard.allow.return_value = True

        mock_response = AsyncMock()
        mock_response.tool_calls = []
        mock_response.content = "Here is a suggestion."
        mock_response.usage_metadata = None
        bound = AsyncMock()
        bound.ainvoke = AsyncMock(return_value=mock_response)
        mock_llm.return_value.bind_tools.return_value = bound

        loop = asyncio.new_event_loop()
        try:
            events = loop.run_until_complete(_collect())
        finally:
            loop.close()

    assert events, "expected at least one SSE event"
    first = events[0]
    assert first.event == "status", f"first event should be 'status', got {first.event!r}"
    payload = json.loads(first.data)
    assert payload.get("state") == "thinking"
    assert "model" not in payload, (
        f"model name must be stripped from thinking status event; got: {payload}"
    )
