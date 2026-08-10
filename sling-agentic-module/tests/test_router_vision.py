"""Router-level guarantees for the Gemini slice."""

from __future__ import annotations

import pytest

from src.llm.router import TASK_ROUTING, _FALLBACK_ORDER, LLMRouter


# The routing table as it stood before this slice. Any change here is a
# production behaviour change and must be deliberate.
_PRE_EXISTING_ROUTES = {
    "summarization": "openai_compatible",
    "classification": "openai_compatible",
    "extraction": "openai_compatible",
    "generation": "anthropic",
    "analysis": "anthropic",
    "code_generation": "anthropic",
    "rewriting": "openai_compatible",
    "conversation": "openai_compatible",
}


def test_vision_extraction_routes_to_gemini():
    assert TASK_ROUTING["vision_extraction"] == "gemini"


@pytest.mark.parametrize("task,provider", sorted(_PRE_EXISTING_ROUTES.items()))
def test_no_pre_existing_route_was_changed(task, provider):
    """Regression guard on the no-reroute promise. Nothing already in
    production may change provider as a side effect of adding Gemini."""
    assert TASK_ROUTING[task] == provider


def test_gemini_has_no_fallback_provider():
    """A silent fallback to a ~100x pricier provider defeats the purpose."""
    assert _FALLBACK_ORDER.get("gemini") is None


def test_gemini_registers_when_key_is_present(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    router = LLMRouter()
    assert "gemini" in router.available_providers


def test_gemini_absent_when_key_is_missing(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    router = LLMRouter()
    assert "gemini" not in router.available_providers
