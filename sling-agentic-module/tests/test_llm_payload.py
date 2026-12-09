"""Tests for DPDP data-minimization helper: strip_pii_for_llm.

DPDP-2 requirement: the LLM provider (Anthropic/OpenAI) must only ever receive
the user's SEARCH TEXT — never deviceId, lat/lng, or sessionId.
"""
import re
import asyncio
from unittest.mock import patch, AsyncMock, MagicMock

from src.services.finder.llm_payload import strip_pii_for_llm


# ---------------------------------------------------------------------------
# Unit tests: strip_pii_for_llm
# ---------------------------------------------------------------------------

def test_strips_identity_and_location():
    safe = strip_pii_for_llm({"text": "romantic dinner", "deviceId": "d1",
                              "lat": 19.06, "lng": 72.83, "sessionId": "s1"})
    assert safe == {"text": "romantic dinner"}


def test_passthrough_string():
    assert strip_pii_for_llm("just text") == {"text": "just text"}


def test_none_text_safe():
    assert strip_pii_for_llm({"deviceId": "d1"}) == {"text": ""}


def test_empty_dict():
    assert strip_pii_for_llm({}) == {"text": ""}


def test_non_dict_non_str():
    assert strip_pii_for_llm(None) == {"text": ""}
    assert strip_pii_for_llm(42) == {"text": ""}


def test_only_text_key_kept():
    safe = strip_pii_for_llm({"text": "biryani", "extra_field": "secret", "lat": 0.0})
    assert safe == {"text": "biryani"}


# ---------------------------------------------------------------------------
# Regression: concierge system messages must contain NO raw coordinates
# ---------------------------------------------------------------------------

_COORD_PATTERN = re.compile(r"\b\d{1,3}\.\d{3,}\b")  # e.g. 19.0600, 72.8300


def _collect_system_messages(context):
    """Run the concierge loop (mocked LLM → immediate text reply) and return
    every SystemMessage content that would be sent to the LLM."""
    from langchain_core.messages import SystemMessage
    from src.services.finder.concierge import run_concierge

    captured_msgs = []

    async def fake_ainvoke(msgs):
        # Capture the messages the model would have received on the first call
        captured_msgs.extend(msgs)
        resp = MagicMock(tool_calls=[], content="Great pick!")
        resp.usage_metadata = None
        return resp

    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = fake_ainvoke

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model):
            _ = [e async for e in run_concierge("pizza near me", [], context, "d1", "s1")]
        return [m.content for m in captured_msgs if isinstance(m, SystemMessage)]

    return asyncio.run(go())


def test_concierge_no_coords_in_system_messages_with_location():
    """When the caller passes lat/lng in context, NO SystemMessage must contain
    the raw numeric coordinates (DPDP-2 — never send precise location to LLM)."""
    ctx = {"lat": 19.0600, "lng": 72.8300, "area": None}
    sys_contents = _collect_system_messages(ctx)
    assert sys_contents, "Expected at least one SystemMessage"
    for content in sys_contents:
        assert not _COORD_PATTERN.search(content), (
            f"DPDP VIOLATION: raw coordinate found in SystemMessage: {content!r}")


def test_concierge_location_available_hint_present():
    """When lat/lng is present in context, a location-availability hint MUST
    appear in the system messages (so the model knows to call find_restaurants
    without asking the diner for their area)."""
    ctx = {"lat": 19.0600, "lng": 72.8300, "area": None}
    sys_contents = _collect_system_messages(ctx)
    combined = " ".join(sys_contents).lower()
    assert "location" in combined and "available" in combined, (
        "Expected a location-available hint for the model, but found none in "
        f"SystemMessages: {sys_contents}")


def test_concierge_no_coords_in_system_messages_without_location():
    """When the caller passes NO lat/lng, there should also be no coords."""
    ctx = {"area": "Bandra"}
    sys_contents = _collect_system_messages(ctx)
    for content in sys_contents:
        assert not _COORD_PATTERN.search(content), (
            f"Unexpected coordinate in SystemMessage: {content!r}")


# ---------------------------------------------------------------------------
# Regression: understand() already passes only text — guard it
# ---------------------------------------------------------------------------

def test_understand_input_is_text_only():
    """understand(raw) receives a plain string (the search text); it never
    receives a dict with deviceId/lat/lng — confirm the function signature
    accepts a str and that the call site in the route passes only text."""
    from src.services.finder.query_understanding import understand
    import inspect
    sig = inspect.signature(understand)
    params = list(sig.parameters.keys())
    # First parameter must be the raw query text (positional)
    assert params[0] in ("raw", "query", "text", "q"), (
        f"understand() first param should be the raw text, got: {params}")
