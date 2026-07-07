import asyncio
from unittest.mock import patch, AsyncMock, MagicMock

from src.tools.owner_tools import add_ingredient_stock, OWNER_WRITE_TOOLS


def _resp(status, payload):
    r = MagicMock()
    r.status_code = status
    r.json.return_value = payload
    r.text = str(payload)
    return r


def test_add_ingredient_stock_posts_to_node():
    captured = {}

    async def fake_post(url, json=None, headers=None):
        captured["url"] = url
        captured["json"] = json
        return _resp(200, {"name": "Onion", "unit": "kg", "before": 5, "after": 25})

    client = MagicMock()
    client.post = AsyncMock(side_effect=fake_post)
    cm = MagicMock()
    cm.__aenter__ = AsyncMock(return_value=client)
    cm.__aexit__ = AsyncMock(return_value=False)

    async def go():
        with patch("src.tools.owner_tools.httpx.AsyncClient", return_value=cm):
            return await add_ingredient_stock("RID", "ING", 20, ingredient_name="Onion", unit="kg")

    out = asyncio.run(go())
    assert out["success"] is True and out["after"] == 25
    assert "/restaurants/RID/ingredients/ING/add-stock" in captured["url"]
    assert captured["json"]["quantity"] == 20


def test_add_ingredient_stock_registered_as_write():
    assert "add_ingredient_stock" in OWNER_WRITE_TOOLS
    from src.agent.ask_graph import WRITE_TOOL_NAMES, ALL_LC_TOOLS
    assert "tool_add_ingredient_stock" in WRITE_TOOL_NAMES
    assert any(t.name == "tool_add_ingredient_stock" for t in ALL_LC_TOOLS)
