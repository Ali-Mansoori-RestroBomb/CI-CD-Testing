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


def test_log_waste_posts_to_node():
    captured = {}

    async def fake_post(url, json=None, headers=None):
        captured["url"] = url
        captured["json"] = json
        return _resp(200, {"name": "Paneer", "unit": "kg", "before": 5, "after": 3})

    client = MagicMock()
    client.post = AsyncMock(side_effect=fake_post)
    cm = MagicMock()
    cm.__aenter__ = AsyncMock(return_value=client)
    cm.__aexit__ = AsyncMock(return_value=False)

    async def go():
        from src.tools.owner_tools import log_ingredient_waste
        with patch("src.tools.owner_tools.httpx.AsyncClient", return_value=cm):
            return await log_ingredient_waste("RID", "ING", 2, ingredient_name="Paneer", unit="kg")

    out = asyncio.run(go())
    assert out["success"] is True and out["after"] == 3 and "/waste" in captured["url"]
    from src.tools.owner_tools import OWNER_WRITE_TOOLS
    from src.agent.ask_graph import WRITE_TOOL_NAMES
    assert "log_ingredient_waste" in OWNER_WRITE_TOOLS and "tool_log_ingredient_waste" in WRITE_TOOL_NAMES


def test_create_offer_posts_to_node():
    captured = {}

    async def fake_post(url, json=None, headers=None):
        captured["url"] = url
        captured["json"] = json
        return _resp(200, {"success": True, "offer_id": "off1", "label": "Happy Hour", "type": "percentage", "value": 20})

    client = MagicMock()
    client.post = AsyncMock(side_effect=fake_post)
    cm = MagicMock()
    cm.__aenter__ = AsyncMock(return_value=client)
    cm.__aexit__ = AsyncMock(return_value=False)

    async def go():
        from src.tools.owner_tools import create_offer
        with patch("src.tools.owner_tools.httpx.AsyncClient", return_value=cm):
            return await create_offer("RID", "Happy Hour", "percentage", 20, duration_minutes=120)

    out = asyncio.run(go())
    assert out["success"] is True and out["offer_id"] == "off1"
    assert "/offers/create" in captured["url"] and captured["json"]["offer_type"] == "percentage"


def test_create_offer_registered_as_write():
    from src.tools.owner_tools import OWNER_WRITE_TOOLS
    from src.agent.ask_graph import WRITE_TOOL_NAMES, ALL_LC_TOOLS
    assert "create_offer" in OWNER_WRITE_TOOLS
    assert "tool_create_offer" in WRITE_TOOL_NAMES
    assert any(t.name == "tool_create_offer" for t in ALL_LC_TOOLS)


def test_create_ingredient_posts_to_node():
    captured = {}
    async def fake_post(url, json=None, headers=None):
        captured["url"] = url; captured["json"] = json
        return _resp(200, {"ingredient_id": "ing9", "name": "Onion", "unit": "kg", "currentStock": 10})
    client = MagicMock(); client.post = AsyncMock(side_effect=fake_post)
    cm = MagicMock(); cm.__aenter__ = AsyncMock(return_value=client); cm.__aexit__ = AsyncMock(return_value=False)
    async def go():
        from src.tools.owner_tools import create_ingredient
        with patch("src.tools.owner_tools.httpx.AsyncClient", return_value=cm):
            return await create_ingredient("RID", "Onion", "kg", minimum_stock=5, initial_stock=10)
    out = asyncio.run(go())
    assert out["success"] is True and out["ingredient_id"] == "ing9"
    assert "/ingredients/create" in captured["url"] and captured["json"]["initial_stock"] == 10
    from src.tools.owner_tools import OWNER_WRITE_TOOLS
    from src.agent.ask_graph import WRITE_TOOL_NAMES
    assert "create_ingredient" in OWNER_WRITE_TOOLS and "tool_create_ingredient" in WRITE_TOOL_NAMES
