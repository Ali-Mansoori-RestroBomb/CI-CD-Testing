"""Non-vision providers must reject attachments loudly, never ignore them."""

from __future__ import annotations

import pytest

from src.llm.anthropic_provider import AnthropicProvider
from src.llm.base import Attachment
from src.llm.openai_compatible_provider import OpenAICompatibleProvider

PNG = Attachment(data=b"\x89PNG", mime_type="image/png")


def _anthropic():
    # Constructing the SDK client makes no network call.
    return AnthropicProvider(api_key="test-key-not-used")


def _openai_compat():
    return OpenAICompatibleProvider(api_base="http://localhost:11434/v1")


async def test_anthropic_rejects_attachments():
    with pytest.raises(NotImplementedError, match="attachments"):
        await _anthropic().generate("sys", "user", attachments=[PNG])


async def test_anthropic_rejects_response_schema():
    with pytest.raises(NotImplementedError, match="response_schema"):
        await _anthropic().generate("sys", "user", response_schema={"type": "object"})


async def test_openai_compatible_rejects_attachments():
    with pytest.raises(NotImplementedError, match="attachments"):
        await _openai_compat().generate("sys", "user", attachments=[PNG])


async def test_openai_compatible_rejects_response_schema():
    with pytest.raises(NotImplementedError, match="response_schema"):
        await _openai_compat().generate("sys", "user", response_schema={"type": "object"})


def test_neither_claims_vision_support():
    assert _anthropic().supports_vision is False
    assert _openai_compat().supports_vision is False
