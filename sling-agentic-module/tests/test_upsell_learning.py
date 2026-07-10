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


# --- reconcile_upsells coverage (the relearning core; silent failure mode if broken) ---
from bson import ObjectId

def _reconcile_setup(sold_count):
    now = datetime(2026, 7, 10, 12, 0, tzinfo=timezone.utc)
    oid = "5f" + "0" * 22   # valid 24-hex → ObjectId
    due = [{"_id": "s1", "itemId": oid, "suggestedAt": now - timedelta(minutes=40), "resolved": False}]
    sug = _coll(due)
    orders = MagicMock(); orders.count_documents = AsyncMock(return_value=sold_count)
    db = MagicMock(); db.__getitem__ = MagicMock(return_value=orders)
    return now, oid, sug, orders, db

def test_reconcile_marks_hit_with_objectid_match():
    now, oid, sug, orders, db = _reconcile_setup(sold_count=1)   # item sold in window → hit
    async def go():
        with patch.object(UL, "_coll", return_value=sug), patch.object(UL, "_get_db", return_value=db):
            return await UL.reconcile_upsells("r1", now=now)
    n = asyncio.run(go())
    assert n == 1
    setdoc = sug.update_one.await_args[0][1]["$set"]
    assert setdoc["resolved"] is True and setdoc["hit"] is True
    # the order query compares items.menuItemId as an ObjectId (not the raw string) — the always-miss trap
    match = orders.count_documents.await_args[0][0]
    assert isinstance(match["items.menuItemId"], ObjectId)

def test_reconcile_marks_miss_when_not_sold():
    now, oid, sug, orders, db = _reconcile_setup(sold_count=0)   # not sold → miss
    async def go():
        with patch.object(UL, "_coll", return_value=sug), patch.object(UL, "_get_db", return_value=db):
            await UL.reconcile_upsells("r1", now=now)
    asyncio.run(go())
    assert sug.update_one.await_args[0][1]["$set"]["hit"] is False
