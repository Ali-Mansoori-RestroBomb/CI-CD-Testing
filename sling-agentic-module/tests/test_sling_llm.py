import asyncio
from unittest.mock import patch, AsyncMock, MagicMock
from src.agent.sling_llm import emit_llm_cost


def test_emit_llm_cost_fires_hook_with_tokens():
    resp = MagicMock(usage_metadata={"input_tokens": 100, "output_tokens": 40})
    captured = {}

    async def fake_emit(payload):
        captured["event"] = payload.event
        captured["data"] = payload.data

    async def go():
        with patch("src.agent.sling_llm.hook_bus.emit", new=AsyncMock(side_effect=fake_emit)):
            await emit_llm_cost("rid1", "sess1", "claude-sonnet-4-20250514", resp)

    asyncio.run(go())
    assert captured["data"]["tokens_in"] == 100
    assert captured["data"]["tokens_out"] == 40
    assert captured["data"]["model"] == "claude-sonnet-4-20250514"


def test_emit_llm_cost_no_usage_is_safe():
    resp = MagicMock(usage_metadata=None)

    async def go():
        with patch("src.agent.sling_llm.hook_bus.emit", new=AsyncMock()) as m:
            await emit_llm_cost("rid1", "sess1", "m", resp)
            return m

    m = asyncio.run(go())
    m.assert_not_called()   # nothing to record → no hook
