"""A3: Verify that /finder/recommend strips internal fields from the HTTP
response and that the concierge status event does not leak the model name."""
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

from src.app import app
from src.models.finder import (
    RecommendResponse,
    RestaurantOut,
    StructuredQuery,
)


def _fake_response() -> RecommendResponse:
    pick = RestaurantOut(
        slug="s1", name="R1", area="Bandra", cuisines=["Indian"], priceBand="mid"
    )
    return RecommendResponse(
        pick=pick,
        backups=[],
        why="great biryani",
        confidence="public-only",
        recId=42,
        no_match=None,
        alternatives=[],
        query_struct=StructuredQuery(raw="biryani in bandra"),
        near_miss=[],
        relaxed=["budget +50%"],
    )


def test_recommend_response_omits_internals():
    """The three internal fields must be absent from the serialised HTTP body."""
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
    assert "near_miss" not in body, "near_miss must be stripped from response"
    assert "relaxed" not in body, "relaxed must be stripped from response"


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
            # Each chunk is a ServerSentEvent with .event and .data attributes
            events.append(chunk)
        return events

    # Patch the LLM so we don't need real credentials.
    with patch("src.services.finder.concierge.build_concierge_llm") as mock_llm, \
         patch("src.services.finder.concierge._cost_guard") as mock_guard:
        # Cost guard allows
        mock_guard.allow.return_value = True

        # LLM returns a terminal response (no tool calls → done on first pass)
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

    # The very first event must be the "thinking" status event.
    # sse_event() returns ServerSentEvent(event="status", data=<json string>)
    assert events, "expected at least one SSE event"
    first = events[0]
    assert first.event == "status", f"first event should be 'status', got {first.event!r}"
    payload = json.loads(first.data)
    assert payload.get("state") == "thinking"
    assert "model" not in payload, (
        f"model name must be stripped from thinking status event; got: {payload}"
    )
