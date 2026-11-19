"""Live Gemini smoke test. Costs money; needs network.

Run explicitly:
    RUN_GEMINI_LIVE=1 .venv/bin/python -m pytest tests/test_gemini_live.py -q -s
"""

from __future__ import annotations

import json
import os
import struct
import zlib

import pytest

pytestmark = pytest.mark.skipif(
    os.getenv("RUN_GEMINI_LIVE") != "1",
    reason="live Gemini test: set RUN_GEMINI_LIVE=1 to run",
)


def _red_dot_png() -> bytes:
    """A valid 1x1 red PNG, built in-process so the test needs no fixture file."""
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)      # 1x1, 8-bit RGB
    raw = b"\x00\xff\x00\x00"                                 # filter byte + red pixel
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


async def test_live_vision_call_returns_parseable_json():
    from src.llm.base import Attachment
    from src.llm.gemini_provider import GeminiProvider

    provider = GeminiProvider()      # reads GEMINI_API_KEY from the environment
    schema = {
        "type": "object",
        "properties": {
            "dominant_colour": {"type": "string"},
            "confidence": {"type": "number"},
        },
        "required": ["dominant_colour"],
    }

    resp = await provider.generate(
        system="You identify colours in images. Reply only with JSON.",
        user_msg="What is the dominant colour of this image?",
        attachments=[Attachment(data=_red_dot_png(), mime_type="image/png")],
        response_schema=schema,
        max_tokens=200,
    )
    await provider.close()

    parsed = json.loads(resp.text)
    assert "dominant_colour" in parsed
    assert resp.tokens_in > 0 and resp.tokens_out > 0
    assert resp.cost_usd > 0
    print(f"\nlive: {resp.model} {resp.tokens_in}in/{resp.tokens_out}out "
          f"${resp.cost_usd:.6f} {resp.latency_ms}ms -> {parsed}")
