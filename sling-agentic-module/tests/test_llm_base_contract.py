"""Contract tests for the LLMProvider base abstractions."""

from __future__ import annotations

import dataclasses

import pytest

from src.llm.base import Attachment, LLMProvider, LLMResponse, compute_cost


class _Dummy(LLMProvider):
    """Minimal concrete provider used to probe ABC defaults."""

    async def generate(self, system, user_msg, **kwargs) -> LLMResponse:
        raise NotImplementedError

    def provider_name(self) -> str:
        return "dummy"

    async def close(self) -> None:
        pass


def test_attachment_carries_bytes_mime_and_optional_filename():
    att = Attachment(data=b"\x89PNG", mime_type="image/png")
    assert att.data == b"\x89PNG"
    assert att.mime_type == "image/png"
    assert att.filename is None


def test_attachment_is_frozen():
    att = Attachment(data=b"x", mime_type="image/png")
    with pytest.raises(dataclasses.FrozenInstanceError):
        att.mime_type = "image/jpeg"


def test_supports_vision_defaults_to_false():
    assert _Dummy().supports_vision is False


def test_gemini_flash_lite_pricing():
    # 1M input at $0.30 + 1M output at $2.50
    assert compute_cost("gemini", "gemini-3.5-flash-lite", 1_000_000, 1_000_000) == pytest.approx(2.80)


def test_gemini_flash_pricing():
    assert compute_cost("gemini", "gemini-3.6-flash", 1_000_000, 0) == pytest.approx(1.50)


def test_unknown_gemini_model_costs_flash_lite_rates_never_zero():
    """A zero default would hide runaway spend from the router's budget guard."""
    cost = compute_cost("gemini", "gemini-model-that-does-not-exist", 1_000_000, 0)
    assert cost == pytest.approx(0.30)
    assert cost > 0
