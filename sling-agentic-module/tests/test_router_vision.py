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


# --- Deterministic caller errors must not open a breaker (I2 / I3) ----------
#
# _build_contents raises AttachmentTooLargeError for an oversize payload, and
# non-vision providers raise UnsupportedParameterError for response_schema/
# attachments they don't support -- both BEFORE any network call, and both
# ProviderInputError subclasses. Neither is evidence the provider is down;
# recording either as a breaker failure lets a handful of bad requests lock
# out every legitimate call for the recovery window. The fakes below raise
# the same marker subclasses the real providers raise post-N1-fix, not bare
# ValueError/NotImplementedError -- see test_pydantic_validation_error_is_
# still_counted_as_a_provider_failure below for why that distinction matters.

from src.agent.circuit_breaker import get_breaker, CircuitOpenError  # noqa: E402
from src.llm.base import (  # noqa: E402
    AttachmentTooLargeError,
    ResponseIncompleteError,
    UnsupportedParameterError,
)


class _SometimesRaisingProvider(LLMProvider):
    """Raises the given exception type for the first N calls, then succeeds.

    Used to simulate a deterministic caller-error rejection (oversize payload,
    unsupported response_schema) that keeps happening until the caller stops
    sending it -- as opposed to `_FakeProvider(fail=True)`, which always fails
    and models a genuine outage.
    """

    def __init__(self, name, exc_type, raise_times, vision=True):
        self._name = name
        self._exc_type = exc_type
        self._raise_times = raise_times
        self._vision = vision
        self.calls = 0

    def provider_name(self):
        return self._name

    @property
    def supports_vision(self):
        return self._vision

    async def generate(self, system, user_msg, *, max_tokens=1024, model=None,
                       temperature=0.3, attachments=None, response_schema=None):
        self.calls += 1
        if self.calls <= self._raise_times:
            raise self._exc_type(f"{self._name} rejected call {self.calls}")
        return LLMResponse(
            text="ok", model="m", provider=self._name,
            tokens_in=1, tokens_out=1, latency_ms=1, cost_usd=0.0,
        )

    async def close(self):
        pass


async def test_repeated_oversize_rejections_leave_the_breaker_closed_then_a_legit_call_succeeds():
    """Reproduces I2: an oversize-payload AttachmentTooLargeError raised before
    any network call must not be recorded as a provider failure. Five in a row
    must not trip the circuit and block the next, legitimate, upload."""
    breaker = get_breaker("llm_gemini", failure_threshold=5, recovery_timeout=60.0)
    baseline = breaker._failure_count

    provider = _SometimesRaisingProvider("gemini", AttachmentTooLargeError, raise_times=5)
    router = _router_with({"gemini": provider})

    for _ in range(5):
        with pytest.raises(AttachmentTooLargeError):
            await router.generate("vision_extraction", "sys", "u", attachments=[PNG])

    assert breaker._failure_count == baseline      # no failures recorded
    assert breaker.state.value == "closed"

    resp = await router.generate("vision_extraction", "sys", "u", attachments=[PNG])
    assert resp.text == "ok"                        # 6th call: not blocked


class _KwargRejectingProvider(LLMProvider):
    """Mirrors AnthropicProvider/OpenAICompatibleProvider: raises
    UnsupportedParameterError when handed response_schema/attachments it
    doesn't support, succeeds otherwise. Unlike `_SometimesRaisingProvider`,
    rejection is conditional on the kwargs, not on call count -- needed for
    tests where a later legitimate (no response_schema) call must succeed.
    """

    def __init__(self, name, vision=False):
        self._name = name
        self._vision = vision
        self.calls = 0

    def provider_name(self):
        return self._name

    @property
    def supports_vision(self):
        return self._vision

    async def generate(self, system, user_msg, *, max_tokens=1024, model=None,
                       temperature=0.3, attachments=None, response_schema=None):
        self.calls += 1
        if response_schema is not None:
            raise UnsupportedParameterError(f"{self._name} does not support response_schema")
        if attachments:
            raise UnsupportedParameterError(f"{self._name} does not support attachments")
        return LLMResponse(
            text="ok", model="m", provider=self._name,
            tokens_in=1, tokens_out=1, latency_ms=1, cost_usd=0.0,
        )

    async def close(self):
        pass


async def test_repeated_response_schema_rejections_leave_both_text_breakers_closed():
    """Reproduces I3: response_schema requested on a text-routed task used to
    fall through to the breaker-counted try and, on failure, retry against the
    fallback -- taking out BOTH text providers' breakers over one caller
    mistake. The primary's rejection must now propagate immediately, and the
    fallback must never even be attempted."""
    primary_breaker = get_breaker("llm_openai_compatible", failure_threshold=3, recovery_timeout=30.0)
    fallback_breaker = get_breaker("llm_anthropic", failure_threshold=5, recovery_timeout=60.0)
    base_primary = primary_breaker._failure_count
    base_fallback = fallback_breaker._failure_count

    primary = _KwargRejectingProvider("openai_compatible", vision=False)
    fallback = _FakeProvider("anthropic", vision=False)
    router = _router_with({"openai_compatible": primary, "anthropic": fallback})

    for _ in range(6):
        with pytest.raises(NotImplementedError):
            await router.generate("extraction", "sys", "u", response_schema={"type": "object"})

    assert primary_breaker._failure_count == base_primary
    assert fallback_breaker._failure_count == base_fallback
    assert fallback.calls == []                     # fallback never attempted

    # A subsequent legitimate call (no response_schema) is not blocked.
    resp = await router.generate("extraction", "sys", "u")
    assert resp.provider == "openai_compatible"


async def test_fallback_rejecting_response_schema_does_not_open_its_own_breaker():
    """Targets the SECOND call site: the primary fails for a genuine reason
    (real outage, correctly recorded), the fallback is then tried and rejects
    response_schema/attachments it doesn't support -- that rejection is a
    caller/input error, not evidence the FALLBACK provider is down, and must
    not open the fallback's breaker either."""
    primary_breaker = get_breaker("llm_openai_compatible", failure_threshold=3, recovery_timeout=30.0)
    fallback_breaker = get_breaker("llm_anthropic", failure_threshold=5, recovery_timeout=60.0)
    base_primary = primary_breaker._failure_count
    base_fallback = fallback_breaker._failure_count

    primary = _FakeProvider("openai_compatible", vision=False, fail=True)      # genuine outage
    fallback = _SometimesRaisingProvider("anthropic", UnsupportedParameterError, raise_times=999, vision=False)
    router = _router_with({"openai_compatible": primary, "anthropic": fallback})

    with pytest.raises(NotImplementedError):
        await router.generate("extraction", "sys", "u", response_schema={"type": "object"})

    assert primary_breaker._failure_count == base_primary + 1   # genuine failure IS recorded
    assert fallback_breaker._failure_count == base_fallback     # caller error is NOT
    assert fallback.calls == 1                                   # fallback WAS attempted


# --- N1 fix: ResponseIncompleteError carved out, without over-widening ------
#
# gemini_provider.py now raises ResponseIncompleteError (a ProviderInputError
# subclass) when a response is truncated (MAX_TOKENS) or safety-blocked. A
# routine 60-item menu against the default max_tokens=1024 truncates
# deterministically on every retry, and gemini has no fallback by design, so
# without this carve-out five such calls open the breaker and the sixth,
# legitimate, call is refused for 60s -- a self-inflicted outage. Each test
# below uses its own task/provider/breaker key so it can't be contaminated by
# -- or contaminate -- breaker state from the tests above.


async def test_repeated_truncated_responses_leave_the_breaker_closed_then_a_legit_call_succeeds(monkeypatch):
    from src.llm import router as router_mod

    monkeypatch.setitem(router_mod.TASK_ROUTING, "_n1_trunc_task", "_n1_trunc_provider")
    breaker = get_breaker("llm__n1_trunc_provider", failure_threshold=5, recovery_timeout=60.0)
    baseline = breaker._failure_count

    provider = _SometimesRaisingProvider("_n1_trunc_provider", ResponseIncompleteError, raise_times=5)
    router = _router_with({"_n1_trunc_provider": provider})

    for _ in range(5):
        with pytest.raises(ResponseIncompleteError):
            await router.generate("_n1_trunc_task", "sys", "u")

    assert breaker._failure_count == baseline       # no failures recorded
    assert breaker.state.value == "closed"

    resp = await router.generate("_n1_trunc_task", "sys", "u")
    assert resp.text == "ok"                          # 6th call: not blocked


async def test_genuine_connection_error_still_opens_the_breaker(monkeypatch):
    """Control for the carve-out: prove it did not go too wide. A real
    transport failure must still be recorded and open the circuit after the
    threshold -- unlike ResponseIncompleteError above."""
    from src.llm import router as router_mod

    monkeypatch.setitem(router_mod.TASK_ROUTING, "_n1_outage_task", "_n1_outage_provider")
    breaker = get_breaker("llm__n1_outage_provider", failure_threshold=5, recovery_timeout=60.0)
    baseline = breaker._failure_count

    provider = _SometimesRaisingProvider("_n1_outage_provider", ConnectionError, raise_times=999)
    router = _router_with({"_n1_outage_provider": provider})

    for _ in range(5):
        with pytest.raises(ConnectionError):
            await router.generate("_n1_outage_task", "sys", "u")

    assert breaker._failure_count == baseline + 5
    assert breaker.state.value == "open"

    with pytest.raises(CircuitOpenError):
        await router.generate("_n1_outage_task", "sys", "u")


async def test_pydantic_validation_error_is_still_counted_as_a_provider_failure(monkeypatch):
    """N5 regression guard: pydantic.ValidationError IS a ValueError subclass
    (google-genai parses every response through model_validate(), so real
    API/SDK schema drift raises exactly this), and the OLD built-in-type
    carve-out silently swallowed it. Keying on ProviderInputError instead
    must NOT swallow it -- only the router's own marker subclasses are
    carved out now."""
    import pydantic
    from src.llm import router as router_mod

    class _Model(pydantic.BaseModel):
        name: str

    class _ValidationErrorProvider(LLMProvider):
        def __init__(self, name):
            self._name = name

        def provider_name(self):
            return self._name

        async def generate(self, system, user_msg, **kw):
            _Model.model_validate({"name": 123})    # raises pydantic.ValidationError

        async def close(self):
            pass

    monkeypatch.setitem(router_mod.TASK_ROUTING, "_n5_task", "_n5_provider")
    breaker = get_breaker("llm__n5_provider", failure_threshold=5, recovery_timeout=60.0)
    baseline = breaker._failure_count

    router = _router_with({"_n5_provider": _ValidationErrorProvider("_n5_provider")})

    for _ in range(5):
        with pytest.raises(pydantic.ValidationError):
            await router.generate("_n5_task", "sys", "u")

    assert breaker._failure_count == baseline + 5    # counted, not carved out
    assert breaker.state.value == "open"


async def test_truncated_call_cost_is_recorded_on_the_cost_tracker(monkeypatch):
    """N2: a truncated/blocked call still spent real tokens -- the router
    must record that spend on the cost tracker before re-raising, or it
    vanishes from the session budget guard that F1 exists to make honest."""
    from src.llm import router as router_mod

    class _TruncatingProvider(LLMProvider):
        def provider_name(self):
            return "_n2_provider"

        async def generate(self, system, user_msg, **kw):
            raise ResponseIncompleteError(
                "truncated", tokens_in=1000, tokens_out=200, cost_usd=0.0023,
            )

        async def close(self):
            pass

    monkeypatch.setitem(router_mod.TASK_ROUTING, "_n2_task", "_n2_provider")
    router = _router_with({"_n2_provider": _TruncatingProvider()})

    with pytest.raises(ResponseIncompleteError):
        await router.generate("_n2_task", "sys", "u")

    assert router.cost_tracker.total_cost_usd == pytest.approx(0.0023)
    assert router.cost_tracker.total_tokens == 1200
    assert router.cost_tracker.call_count == 1
