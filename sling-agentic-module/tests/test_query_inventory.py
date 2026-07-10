import asyncio
from unittest.mock import patch, MagicMock, AsyncMock
from src.tools.owner_tools import query_inventory

def _fake_db(rows):
    cursor = MagicMock()
    cursor.limit.return_value = cursor
    cursor.to_list = AsyncMock(return_value=rows)
    coll = MagicMock(); coll.find.return_value = cursor
    db = MagicMock(); db.__getitem__ = MagicMock(return_value=coll)
    return db

def test_query_inventory_returns_stock_with_low_flag():
    rows = [
        {"name": "Avocado", "currentStock": 12, "unit": "pc", "minimumStock": 20},
        {"name": "Paneer", "currentStock": 5, "unit": "kg", "minimumStock": 2},
    ]
    async def go():
        with patch("src.tools.owner_tools._get_db", return_value=_fake_db(rows)):
            return await query_inventory("666f6f6f6f6f6f6f6f6f6f6f", "avocado")
    out = asyncio.run(go())
    assert out["count"] == 2
    avo = next(i for i in out["ingredients"] if i["name"] == "Avocado")
    assert avo["currentStock"] == 12 and avo["unit"] == "pc" and avo["low"] is True
    assert next(i for i in out["ingredients"] if i["name"] == "Paneer")["low"] is False

def test_query_inventory_empty_when_no_db():
    async def go():
        with patch("src.tools.owner_tools._get_db", return_value=None):
            return await query_inventory("rid")
    assert asyncio.run(go())["ingredients"] == []
