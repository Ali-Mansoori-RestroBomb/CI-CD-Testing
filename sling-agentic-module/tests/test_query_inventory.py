import asyncio
from unittest.mock import patch, MagicMock, AsyncMock

from bson import ObjectId

from src.tools.owner_tools import query_inventory
from tests.conftest import FAKE_RID

def _fake_db(rows):
    cursor = MagicMock()
    cursor.limit.return_value = cursor
    cursor.to_list = AsyncMock(return_value=rows)
    coll = MagicMock(); coll.find.return_value = cursor
    coll.find_one = AsyncMock(return_value=None)  # no restaurant doc found → legacy source
    db = MagicMock(); db.__getitem__ = MagicMock(return_value=coll)
    return db

def _fake_db_by_collection(restaurant_doc, ingredient_rows_by_collection):
    """Routes db["<name>"] to per-collection find()/find_one() results, with .limit() support."""
    def make_coll(name):
        rows = ingredient_rows_by_collection.get(name, [])
        cursor = MagicMock()
        cursor.limit.return_value = cursor
        cursor.to_list = AsyncMock(return_value=rows)
        coll = MagicMock()
        coll.find.return_value = cursor
        coll.find_one = AsyncMock(return_value=restaurant_doc)
        return coll
    db = MagicMock()
    db.__getitem__ = MagicMock(side_effect=make_coll)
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


def test_query_inventory_reads_v2_when_flag_set():
    db = _fake_db_by_collection(
        {"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}},
        {"ingredients_v2": [{"_id": ObjectId(), "name": "Avocado", "stock": 12, "unit": "pc", "par": 20}]},
    )
    async def go():
        with patch("src.tools.owner_tools._get_db", return_value=db):
            return await query_inventory(FAKE_RID)
    out = asyncio.run(go())
    assert out["count"] == 1
    avo = out["ingredients"][0]
    assert avo["name"] == "Avocado" and avo["currentStock"] == 12 and avo["minimumStock"] == 20
    assert avo["low"] is True
