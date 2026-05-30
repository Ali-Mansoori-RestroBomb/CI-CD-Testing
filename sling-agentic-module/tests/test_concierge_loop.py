import asyncio, json
from unittest.mock import patch, AsyncMock, MagicMock
from src.services.finder.concierge import run_concierge

def test_loop_emits_card_then_done():
    tool_call = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "biryani in bandra"}, "id": "t1"}], content="")
    final = MagicMock(tool_calls=[], content="Try Khane Khas in Bandra West.")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[tool_call, final])
    summary = {"pick": {"name": "Khane Khas"}, "confidence": "public-only"}
    full = {"pick": {"slug": "khane-khas", "name": "Khane Khas", "area": "Bandra West"}, "backups": []}

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model), \
             patch("src.services.finder.concierge.find_restaurants", new=AsyncMock(return_value=(summary, full))):
            events = [e async for e in run_concierge("biryani in bandra", [], None, "d1", None)]
        kinds = [e.event for e in events]
        assert "card" in kinds and kinds[-1] == "done"
    asyncio.run(go())
