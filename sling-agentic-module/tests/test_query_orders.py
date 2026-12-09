import asyncio
from unittest.mock import patch, MagicMock, AsyncMock
from src.tools.owner_tools import query_orders

def _fake_db(rows):
    cursor = MagicMock()
    cursor.limit.return_value = cursor
    cursor.to_list = AsyncMock(return_value=rows)
    coll = MagicMock(); coll.find.return_value = cursor
    db = MagicMock(); db.__getitem__ = MagicMock(return_value=coll)
    return db

def test_query_orders_reports_unpaid():
    rows = [
        {"total": 200, "paymentMethod": "cash", "items": []},
        {"total": 150, "paymentMethod": None, "items": []},
        {"total": 100, "items": []},  # missing paymentMethod → unpaid
    ]
    async def go():
        with patch("src.tools.owner_tools._get_db", return_value=_fake_db(rows)), \
             patch("src.tools.owner_tools.get_business_tz", new=AsyncMock(return_value="Asia/Kolkata")):
            return await query_orders("666f6f6f6f6f6f6f6f6f6f6f")
    out = asyncio.run(go())
    assert out["total_orders"] == 3
    assert out["unpaid_orders"] == 2
    assert out["unpaid_amount"] == 250
    assert out["by_payment"]["cash"] == 1
    assert out["by_payment"]["unpaid"] == 2
