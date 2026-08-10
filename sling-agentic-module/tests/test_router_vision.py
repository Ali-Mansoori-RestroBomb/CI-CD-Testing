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


# --- Kwarg threading and the vision guard ------------------------------------

from src.llm.base import Attachment, LLMProvider, LLMResponse  # noqa: E402

PNG = Attachment(data=b"\x89PNG", mime_type="image/png")


class _FakeProvider(LLMProvider):
    def __init__(self, name, vision=False, fail=False):
        self._name = name
        self._vision = vision
        self._fail = fail
        self.calls: list[dict] = []

    def provider_name(self):
        return self._name

    @property
    def supports_vision(self):
        return self._vision

    async def generate(self, system, user_msg, *, max_tokens=1024, model=None,
                       temperature=0.3, attachments=None, response_schema=None):
        self.calls.append({"attachments": attachments, "response_schema": response_schema})
        if self._fail:
            raise RuntimeError(f"{self._name} is down")
        return LLMResponse(
            text="ok", model="m", provider=self._name,
            tokens_in=1, tokens_out=1, latency_ms=1, cost_usd=0.0,
        )

    async def close(self):
        pass


def _router_with(providers: dict) -> LLMRouter:
    router = LLMRouter.__new__(LLMRouter)      # bypass _init_providers / env
    from src.llm.base import LLMCostTracker
    router._providers = providers
    router._cost_tracker = LLMCostTracker()
    router._session_budget_usd = 100.0
    return router


async def test_attachments_and_schema_reach_the_provider():
    gem = _FakeProvider("gemini", vision=True)
    router = _router_with({"gemini": gem})

    await router.generate(
        "vision_extraction", "sys", "user",
        attachments=[PNG], response_schema={"type": "object"},
    )

    assert gem.calls[0]["attachments"] == [PNG]
    assert gem.calls[0]["response_schema"] == {"type": "object"}


async def test_router_refuses_attachments_for_a_non_vision_provider():
    text_only = _FakeProvider("openai_compatible", vision=False)
    router = _router_with({"openai_compatible": text_only})

    with pytest.raises(RuntimeError, match="cannot accept attachments"):
        await router.generate("extraction", "sys", "user", attachments=[PNG])

    assert text_only.calls == []      # never called


async def test_router_does_not_fall_back_to_a_non_vision_provider(monkeypatch):
    """With attachments in play, a text-only fallback would silently
    downgrade a vision job — re-raise the primary error instead."""
    from src.llm import router as router_mod

    failing_vision = _FakeProvider("gemini", vision=True, fail=True)
    text_only = _FakeProvider("anthropic", vision=False)
    monkeypatch.setitem(router_mod._FALLBACK_ORDER, "gemini", "anthropic")
    r = _router_with({"gemini": failing_vision, "anthropic": text_only})

    with pytest.raises(RuntimeError, match="gemini is down"):
        await r.generate("vision_extraction", "sys", "user", attachments=[PNG])

    assert text_only.calls == []      # fallback never attempted


async def test_text_only_calls_still_fall_back_normally(monkeypatch):
    from src.llm import router as router_mod

    failing = _FakeProvider("gemini", vision=True, fail=True)
    backup = _FakeProvider("anthropic", vision=False)
    monkeypatch.setitem(router_mod._FALLBACK_ORDER, "gemini", "anthropic")
    r = _router_with({"gemini": failing, "anthropic": backup})

    resp = await r.generate("vision_extraction", "sys", "user")   # no attachments

    assert resp.provider == "anthropic"
    assert len(backup.calls) == 1


async def test_vision_capable_fallback_still_receives_the_attachments(monkeypatch):
    """Primary fails, fallback CAN do vision — the images must reach it.

    This is the ONLY test that exercises the fallback call site WITH attachments.
    Without it, deleting `attachments=`/`response_schema=` from that second
    `fallback.generate(...)` call is invisible: the other attachments+fallback
    test uses a non-vision fallback, where the guard fires and `.generate()` is
    never reached at all. Added after a review mutation-tested exactly that and
    found the whole suite stayed green.
    """
    from src.llm import router as router_mod

    failing = _FakeProvider("gemini", vision=True, fail=True)
    backup = _FakeProvider("anthropic", vision=True)
    monkeypatch.setitem(router_mod._FALLBACK_ORDER, "gemini", "anthropic")
    r = _router_with({"gemini": failing, "anthropic": backup})

    resp = await r.generate(
        "vision_extraction", "sys", "user",
        attachments=[PNG], response_schema={"type": "object"},
    )

    assert resp.provider == "anthropic"
    assert backup.calls[0]["attachments"] == [PNG]
    assert backup.calls[0]["response_schema"] == {"type": "object"}
