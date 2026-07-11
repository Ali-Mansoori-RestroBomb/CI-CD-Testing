import asyncio
from datetime import datetime, timezone, timedelta
from unittest.mock import patch, MagicMock, AsyncMock
from src.orchestrator import advice_ledger as al

def _fake_coll(open_docs):
    coll = MagicMock()
    cur = MagicMock(); cur.to_list = AsyncMock(return_value=open_docs)
    coll.find = MagicMock(return_value=cur)
    coll.update_one = AsyncMock()
    return coll

def test_daily_loss_only_accrues_for_stock_and_dead_hour():
    assert al._daily_loss({"category": "stock", "impact_inr": 400}) == 400
    assert al._daily_loss({"category": "dead_hour", "impact_inr": 90}) == 90
    assert al._daily_loss({"category": "payments", "impact_inr": 880}) == 0

def test_persisted_item_escalates_with_accrued_loss():
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    open_docs = [{"_id": "d1", "itemId": "stock:i1", "firstSeenAt": now - timedelta(days=3),
                  "dailyLoss": 400, "resolvedAt": None}]
    items = [{"id": "stock:i1", "category": "stock", "impact_inr": 400, "urgency": 1.0, "title": "Avocado khatam"}]
    async def go():
        with patch.object(al, "_coll", return_value=_fake_coll(open_docs)):
            return await al.review_and_record("r1", items, now=now)
    out = asyncio.run(go())
    it = items[0]
    assert it.get("escalated") is True
    assert it["days_pending"] == 3 and it["accrued_loss_inr"] == 1200   # 400/day × 3
    assert "3 din" in it["title"] and "1200" in it["title"]
    assert out["acknowledgments"] == []                                  # nothing resolved

def test_resolved_item_yields_acknowledgment():
    now = datetime(2026, 7, 7, tzinfo=timezone.utc)
    open_docs = [{"_id": "d1", "itemId": "stock:i1", "category": "stock",
                  "firstSeenAt": now - timedelta(days=2), "dailyLoss": 400, "resolvedAt": None}]
    items = [{"id": "payments:unpaid", "category": "payments", "impact_inr": 500, "urgency": 0.7, "title": "unpaid"}]
    async def go():
        coll = _fake_coll(open_docs)
        with patch.object(al, "_coll", return_value=coll):
            res = await al.review_and_record("r1", items, now=now)
            return res, coll
    out, coll = asyncio.run(go())
    assert out["acknowledgments"] and "✅" in out["acknowledgments"][0]
    assert coll.update_one.await_count >= 1  # resolvedAt was set via update_one

def test_no_mongo_degrades_gracefully():
    items = [{"id": "x", "category": "stock", "impact_inr": 400, "urgency": 1.0, "title": "t"}]
    async def go():
        with patch.object(al, "_coll", return_value=None):
            return await al.review_and_record("r1", items)
    out = asyncio.run(go())
    assert out == {"acknowledgments": []} and items[0].get("escalated") is None

def test_get_history_returns_every_suggestion_ever():
    docs = [{"itemId": "stock:i1", "resolvedAt": "x"}, {"itemId": "payments:unpaid", "resolvedAt": None}]
    coll = MagicMock()
    cur = MagicMock(); cur.sort = MagicMock(return_value=cur); cur.to_list = AsyncMock(return_value=docs)
    coll.find = MagicMock(return_value=cur)
    async def go():
        with patch.object(al, "_coll", return_value=coll):
            allh = await al.get_history("r1")
            await al.get_history("r1", include_resolved=False)
            return allh, coll
    allh, coll = asyncio.run(go())
    assert len(allh) == 2                                          # resolved + open, nothing dropped
    assert coll.find.call_args_list[-1][0][0].get("resolvedAt") is None  # open-only filter applied


def test_item_label_prefers_ingredient_name():
    it = {'id': 'stock:6a3618029aeb6f102d024835',
          'title': '⚠️ Tomato Ketchup khatam (-270 piece) — reorder karo',
          'action': {'params': {'ingredient_name': 'Tomato Ketchup'}}}
    assert al._item_label(it) == 'Tomato Ketchup'


def test_item_label_falls_back_to_cleaned_title():
    it = {'id': 'stock:abc', 'title': '⚠️ Oregano Flakes khatam (-79 piece) — reorder karo'}
    assert al._item_label(it) == 'Oregano Flakes'


def test_resolved_ack_uses_label_not_id():
    ack = al._resolved_ack({'label': 'Tomato Ketchup', 'itemId': 'stock:6a3618029aeb6f102d024835'}, 1)
    assert 'Tomato Ketchup' in ack
    assert '6a3618029aeb6f102d024835' not in ack


def test_resolved_ack_legacy_row_without_label_still_works():
    # No label (legacy row) → falls back to the id tail (no crash).
    ack = al._resolved_ack({'itemId': 'stock:xyz'}, 0)
    assert 'theek ho gaya' in ack


def test_record_stores_label_for_ack(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock, MagicMock
    coll = MagicMock()
    cur = MagicMock(); cur.to_list = AsyncMock(return_value=[])
    coll.find = MagicMock(return_value=cur)
    coll.update_one = AsyncMock()
    monkeypatch.setattr(al, '_coll', lambda: coll)
    item = {'id': 'stock:i1', 'category': 'stock', 'impact_inr': 400,
            'title': '⚠️ Onion khatam', 'action': {'params': {'ingredient_name': 'Onion'}}}
    asyncio.run(al.review_and_record('r1', [item]))
    # the upsert $set must carry the human label
    _, kwargs = coll.update_one.call_args
    set_doc = coll.update_one.call_args[0][1]['$set']
    assert set_doc['label'] == 'Onion'
