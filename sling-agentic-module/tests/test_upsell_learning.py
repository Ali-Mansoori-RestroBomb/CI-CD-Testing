import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import patch, MagicMock, AsyncMock
from src.orchestrator import upsell_learning as UL

def _coll(docs=None):
    coll = MagicMock()
    cur = MagicMock(); cur.to_list = AsyncMock(return_value=docs or [])
    coll.find = MagicMock(return_value=cur)
    coll.find_one = AsyncMock(return_value=None)
    coll.insert_one = AsyncMock(); coll.update_one = AsyncMock()
    coll.count_documents = AsyncMock(return_value=0)
    return coll

def test_log_upsell_inserts_when_no_recent():
    coll = _coll()
    async def go():
        with patch.object(UL, "_coll", return_value=coll):
            await UL.log_upsell("r1", "i1", "Pancake")
    asyncio.run(go())
    coll.insert_one.assert_awaited_once()

def test_log_upsell_dedupes_recent():
    coll = _coll(); coll.find_one = AsyncMock(return_value={"_id": "x"})   # a recent unresolved exists
    async def go():
        with patch.object(UL, "_coll", return_value=coll):
            await UL.log_upsell("r1", "i1", "Pancake")
    asyncio.run(go())
    coll.insert_one.assert_not_awaited()

def test_get_upsell_stats_aggregates():
    now = datetime(2026, 7, 10, tzinfo=timezone.utc)
    docs = [{"itemId": "i1", "resolved": True, "hit": True},
            {"itemId": "i1", "resolved": True, "hit": False},
            {"itemId": "i2", "resolved": True, "hit": True}]
    coll = _coll(docs)
    async def go():
        with patch.object(UL, "_coll", return_value=coll):
            return await UL.get_upsell_stats("r1")
    stats = asyncio.run(go())
    assert stats["i1"]["suggested"] == 2 and stats["i1"]["hits"] == 1 and stats["i1"]["rate"] == 0.5
    assert stats["i2"]["rate"] == 1.0
