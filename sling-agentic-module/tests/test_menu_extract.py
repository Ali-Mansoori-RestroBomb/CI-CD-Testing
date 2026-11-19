"""Orchestrator for one file: model call → JSON → post-processing → result."""

from __future__ import annotations

import json

from google.genai import errors

from src.agent.circuit_breaker import CircuitOpenError
from src.llm.base import AttachmentTooLargeError, LLMResponse, ResponseIncompleteError
from src.orchestrator.menu_extract import (
    MENU_SCHEMA,
    classify_error,
    extract_menu_file,
)


class _StubRouter:
    def __init__(self, text=None, raises=None):
        self._text, self._raises = text, raises
        self.calls = []

    async def generate(self, task_type, system, user_msg, **kw):
        self.calls.append({"task_type": task_type, "system": system, "user_msg": user_msg, **kw})
        if self._raises:
            raise self._raises
        return LLMResponse(text=self._text, model="gemini-3.5-flash-lite", provider="gemini",
                           tokens_in=1032, tokens_out=790, latency_ms=5, cost_usd=0.0023)


_GOOD = {
    "page_quality": {"legible": True, "issues": ["multi_column"]},
    "categories": [{"ref": "c1", "name": "Starters", "source_page": 1}],
    "items": [{"ref": "i1", "category_ref": "c1", "name": "Paneer Tikka", "price": 280,
               "price_text": "280/-", "is_veg": True, "confidence": 0.93, "source_page": 1}],
    "variants": [],
}


def _api_error(code, message="boom"):
    return errors.APIError(code, {"error": {"message": message, "status": "ERROR"}})


async def test_success_returns_normalised_items_and_usage():
    router = _StubRouter(text=json.dumps(_GOOD))
    out = await extract_menu_file(data=b"img", mime_type="image/jpeg", filename="p1.jpg",
                                  hints={"currency": "INR"}, router=router)
    assert out["ok"] is True
    assert out["items"][0]["name"] == "Paneer Tikka"
    assert out["items"][0]["category_name"] == "Starters"
    assert out["usage"] == {"model": "gemini-3.5-flash-lite", "provider": "gemini",
                            "tokens_in": 1032, "tokens_out": 790, "cost_usd": 0.0023}


async def test_call_uses_vision_route_schema_attachment_and_zero_temperature():
    router = _StubRouter(text=json.dumps(_GOOD))
    await extract_menu_file(data=b"img", mime_type="image/png", filename=None, hints=None, router=router)
    call = router.calls[0]
    assert call["task_type"] == "vision_extraction"
    assert call["response_schema"] is MENU_SCHEMA
    assert call["attachments"][0].data == b"img"
    assert call["attachments"][0].mime_type == "image/png"
    assert call["temperature"] == 0.0
    assert call["max_tokens"] == 16000


async def test_illegible_page_is_a_failure_with_issues():
    bad = {**_GOOD, "page_quality": {"legible": False, "issues": ["blur", "glare"]}}
    out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                  router=_StubRouter(text=json.dumps(bad)))
    assert out["ok"] is False
    assert out["error_code"] == "unreadable"
    assert out["issues"] == ["blur", "glare"]
    assert out["usage"]["cost_usd"] == 0.0023


async def test_non_json_output_is_bad_output():
    out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                  router=_StubRouter(text="Sure! Here is the menu:"))
    assert out == {"ok": False, "error_code": "bad_output",
                   "message": "Model output was not a JSON object",
                   "usage": out["usage"]}


async def test_json_array_is_bad_output():
    out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                  router=_StubRouter(text="[]"))
    assert out["error_code"] == "bad_output"


async def test_router_exception_is_classified_not_raised():
    out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                  router=_StubRouter(raises=_api_error(402, "credits depleted")))
    assert out["ok"] is False
    assert out["error_code"] == "provider_unavailable"


def test_classify_error_table():
    assert classify_error(AttachmentTooLargeError("big")) == "too_large"
    assert classify_error(ResponseIncompleteError("cut", tokens_in=1, tokens_out=1, cost_usd=0.0)) == "incomplete"
    assert classify_error(CircuitOpenError("gemini", 30)) == "provider_unavailable"
    assert classify_error(_api_error(402)) == "provider_unavailable"
    assert classify_error(_api_error(401)) == "provider_unavailable"
    assert classify_error(_api_error(403)) == "provider_unavailable"
    assert classify_error(_api_error(429)) == "rate_limited"
    # Credit exhaustion can also arrive as 429 RESOURCE_EXHAUSTED with a billing message.
    assert classify_error(_api_error(429, "Your prepayment credits are depleted")) == "provider_unavailable"
    assert classify_error(_api_error(500)) == "provider_error"
    assert classify_error(RuntimeError("Session cost budget exceeded: $0.51 >= $0.50.")) == "budget"
    assert classify_error(RuntimeError("No LLM provider available for task 'vision_extraction'.")) == "provider_unavailable"
    assert classify_error(ValueError("anything else")) == "provider_error"


async def test_malformed_entry_is_bad_output_with_usage_not_a_raise():
    for bad in ({**_GOOD, "items": [42]}, {**_GOOD, "page_quality": "legible"}):
        out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                      router=_StubRouter(text=json.dumps(bad)))
        assert out == {"ok": False, "error_code": "bad_output",
                       "message": "Model output did not match the menu schema",
                       "usage": {"model": "gemini-3.5-flash-lite", "provider": "gemini",
                                 "tokens_in": 1032, "tokens_out": 790, "cost_usd": 0.0023}}
