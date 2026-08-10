"""Unit tests for GeminiProvider. No network: the client is always a stub."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from src.llm.base import Attachment
from src.llm.gemini_provider import GeminiProvider


class StubUsage:
    """Mirrors google.genai types.GenerateContentResponseUsageMetadata."""

    def __init__(self, tin=100, tout=50):
        self.prompt_token_count = tin
        self.candidates_token_count = tout
        # Real responses carry these too. They must NOT be billed.
        self.thoughts_token_count = 999
        self.cached_content_token_count = 777
        self.tool_use_prompt_token_count = 555
        self.total_token_count = tin + tout


class StubResponse:
    """Mirrors google.genai types.GenerateContentResponse."""

    def __init__(self, text="hello", usage=None):
        self.text = text
        self.usage_metadata = usage or StubUsage()


class StubClient:
    """Records calls so tests can assert on the payload without a network."""

    def __init__(self, response=None, raises=None):
        self.calls: list[dict] = []
        self._response = response or StubResponse()
        self._raises = raises
        self.aio = SimpleNamespace(
            models=SimpleNamespace(generate_content=self._generate_content)
        )

    async def _generate_content(self, **kwargs):
        self.calls.append(kwargs)
        if self._raises is not None:
            raise self._raises
        return self._response


def _provider(client=None, **kw):
    return GeminiProvider(client=client or StubClient(), **kw)


def test_provider_name_and_vision_flag():
    p = _provider()
    assert p.provider_name() == "gemini"
    assert p.supports_vision is True


async def test_text_only_generate_maps_response_fields():
    client = StubClient(StubResponse(text="  extracted  ", usage=StubUsage(1000, 500)))
    resp = await _provider(client).generate("sys", "user msg")

    assert resp.text == "extracted"          # stripped
    assert resp.provider == "gemini"
    assert resp.tokens_in == 1000
    assert resp.tokens_out == 500
    assert resp.latency_ms >= 0


async def test_thought_and_cached_tokens_do_not_leak_into_billed_counts():
    """prompt_token_count / candidates_token_count are the billed figures."""
    client = StubClient(StubResponse(usage=StubUsage(100, 50)))
    resp = await _provider(client).generate("sys", "user")

    assert resp.tokens_in == 100
    assert resp.tokens_out == 50


async def test_none_token_counts_are_treated_as_zero():
    """The SDK leaves these unset on some responses; cost arithmetic must hold."""
    usage = StubUsage()
    usage.prompt_token_count = None
    usage.candidates_token_count = None
    resp = await _provider(StubClient(StubResponse(usage=usage))).generate("s", "u")

    assert resp.tokens_in == 0
    assert resp.tokens_out == 0
    assert resp.cost_usd == 0.0


async def test_cost_uses_the_gemini_pricing_table():
    client = StubClient(StubResponse(usage=StubUsage(1_000_000, 1_000_000)))
    resp = await _provider(client, default_model="gemini-3.5-flash-lite").generate("s", "u")

    assert resp.cost_usd == pytest.approx(2.80)   # 0.30 in + 2.50 out


async def test_user_message_becomes_the_first_content_part():
    client = StubClient()
    await _provider(client).generate("sys", "what is this")

    contents = client.calls[0]["contents"]
    assert contents[0].text == "what is this"


async def test_system_prompt_and_sampling_live_on_the_config():
    client = StubClient()
    await _provider(client).generate("be terse", "u", max_tokens=321, temperature=0.7)

    cfg = client.calls[0]["config"]
    assert cfg.system_instruction == "be terse"
    assert cfg.max_output_tokens == 321
    assert cfg.temperature == pytest.approx(0.7)


async def test_model_override_is_honoured():
    client = StubClient()
    await _provider(client).generate("s", "u", model="gemini-3.6-flash")
    assert client.calls[0]["model"] == "gemini-3.6-flash"


def test_missing_api_key_raises_when_no_client_injected(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(ValueError, match="GEMINI_API_KEY"):
        GeminiProvider()


# --- Vision, structured output, guards ---------------------------------------

from google.genai import errors  # noqa: E402

from src.llm.gemini_provider import _MAX_INLINE_BYTES, _is_retryable  # noqa: E402


def _api_error(code: int) -> errors.APIError:
    """errors.APIError(code: int, response_json: Any) — signature confirmed in Task 1."""
    return errors.APIError(code, {"error": {"message": "boom", "status": "ERROR"}})


async def test_attachment_becomes_an_inline_data_part_with_raw_bytes():
    client = StubClient()
    raw = b"\x89PNG\r\n\x1a\n-fake-bytes"
    await _provider(client).generate(
        "sys", "read this", attachments=[Attachment(data=raw, mime_type="image/png")]
    )

    contents = client.calls[0]["contents"]
    assert len(contents) == 2
    assert contents[0].text == "read this"
    # Part.from_bytes stores RAW bytes; the SDK encodes at serialization time.
    assert contents[1].inline_data.data == raw
    assert contents[1].inline_data.mime_type == "image/png"


async def test_pdf_attachment_keeps_its_mime_type():
    client = StubClient()
    await _provider(client).generate(
        "sys", "read", attachments=[Attachment(data=b"%PDF-1.4", mime_type="application/pdf")]
    )
    assert client.calls[0]["contents"][1].inline_data.mime_type == "application/pdf"


async def test_multiple_attachments_preserve_order_after_the_text_part():
    client = StubClient()
    atts = [
        Attachment(data=b"one", mime_type="image/jpeg"),
        Attachment(data=b"two", mime_type="image/jpeg"),
        Attachment(data=b"three", mime_type="image/jpeg"),
    ]
    await _provider(client).generate("sys", "u", attachments=atts)

    contents = client.calls[0]["contents"]
    assert [p.inline_data.data for p in contents[1:]] == [b"one", b"two", b"three"]


async def test_response_schema_sets_json_mime_type_and_schema():
    client = StubClient()
    schema = {"type": "object", "properties": {"name": {"type": "string"}}}
    await _provider(client).generate("sys", "u", response_schema=schema)

    cfg = client.calls[0]["config"]
    assert cfg.response_mime_type == "application/json"
    assert cfg.response_schema == schema


async def test_no_json_mime_type_when_schema_is_omitted():
    client = StubClient()
    await _provider(client).generate("sys", "u")

    cfg = client.calls[0]["config"]
    assert cfg.response_mime_type is None
    assert cfg.response_schema is None


async def test_oversize_attachments_raise_before_any_api_call():
    client = StubClient()
    huge = Attachment(data=b"\x00" * (_MAX_INLINE_BYTES + 1), mime_type="image/jpeg")

    with pytest.raises(ValueError, match="Files API"):
        await _provider(client).generate("sys", "u", attachments=[huge])

    assert client.calls == []          # nothing was sent


async def test_model_override_also_changes_the_pricing_row():
    """A call-time override must be costed at the OVERRIDDEN model's rate.

    Added after the Task 4 review flagged that nothing pinned this: a provider
    that resolved the model for the request but costed it against the default
    would misreport spend silently, and the session budget guard would drift.
    """
    client = StubClient(StubResponse(usage=StubUsage(1_000_000, 0)))
    resp = await _provider(client, default_model="gemini-3.5-flash-lite").generate(
        "s", "u", model="gemini-3.6-flash"
    )

    assert resp.model == "gemini-3.6-flash"
    assert resp.cost_usd == pytest.approx(1.50)   # flash input rate, not flash-lite's 0.30


def test_retry_predicate_classifies_by_status_code():
    assert _is_retryable(_api_error(429)) is True
    assert _is_retryable(_api_error(503)) is True
    assert _is_retryable(_api_error(400)) is False
    assert _is_retryable(ValueError("unrelated")) is False
