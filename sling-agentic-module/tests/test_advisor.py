import asyncio
from unittest.mock import patch, AsyncMock

from src.orchestrator.advisor import _score, _rank
from src.orchestrator import advisor as adv


def test_score_weights_impact_urgency_confidence():
    hi = _score({"impact_inr": 1000, "urgency": 1.0, "confidence": 1.0})
    lo = _score({"impact_inr": 1000, "urgency": 0.2, "confidence": 0.5})
    assert hi > lo > 0
    assert _score({"impact_inr": 0, "urgency": 1.0, "confidence": 1.0}) == 0  # no ₹ at stake → 0


def test_rank_sorts_and_truncates():
    items = [
        {"id": "a", "impact_inr": 100, "urgency": 0.5, "confidence": 0.5},
        {"id": "b", "impact_inr": 2000, "urgency": 1.0, "confidence": 1.0},
        {"id": "c", "impact_inr": 500, "urgency": 0.9, "confidence": 0.8},
    ]
    ranked = _rank(items, top_n=2)
    assert [r["id"] for r in ranked] == ["b", "c"]
    assert all("priority" in r for r in ranked)


def test_low_stock_items_flags_negative_and_low():
    inv = {"ingredients": [
        {"id": "i1", "name": "Avocado", "currentStock": -0.25, "unit": "piece", "minimumStock": 5, "low": True},
        {"id": "i2", "name": "Cheese", "currentStock": 20, "unit": "kg", "minimumStock": 5, "low": False},
    ]}
    async def go():
        with patch.object(adv, "query_inventory", new=AsyncMock(return_value=inv)):
            return await adv._low_stock_items("r1")
    items = asyncio.run(go())
    assert len(items) == 1                                  # only the low one
    it = items[0]
    assert it["category"] == "stock" and "Avocado" in it["title"]
    assert it["action"]["tool"] == "tool_add_ingredient_stock"
    assert it["action"]["params"]["ingredient_id"] == "i1"
    assert it["action"]["params"]["quantity"] > 0           # tops up toward minimum

def test_unpaid_item_from_orders():
    async def go():
        with patch.object(adv, "query_orders", new=AsyncMock(return_value={"unpaid_orders": 3, "unpaid_amount": 880})):
            return await adv._unpaid_item("r1")
    items = asyncio.run(go())
    assert len(items) == 1 and items[0]["impact_inr"] == 880 and "3" in items[0]["title"]

def test_unpaid_item_empty_when_none():
    async def go():
        with patch.object(adv, "query_orders", new=AsyncMock(return_value={"unpaid_orders": 0, "unpaid_amount": 0})):
            return await adv._unpaid_item("r1")
    assert asyncio.run(go()) == []


def test_dead_hour_item_flags_slow_slot():
    orders = {"orders_by_group": [
        {"hour": "14:00", "orders": 1, "revenue": 120},
        {"hour": "20:00", "orders": 30, "revenue": 6000},
    ]}
    async def go():
        with patch.object(adv, "query_orders", new=AsyncMock(return_value=orders)):
            return await adv._dead_hour_items("r1")
    items = asyncio.run(go())
    assert items and items[0]["category"] == "dead_hour"
    assert items[0]["action"]["tool"] == "tool_create_offer"

def test_compute_advisor_composes_and_ranks():
    inv = {"ingredients": [{"id": "i1", "name": "Avocado", "currentStock": -1, "unit": "piece", "minimumStock": 5, "low": True}]}
    async def go():
        with patch.object(adv, "_low_stock_items", new=AsyncMock(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             patch.object(adv, "_unpaid_item", new=AsyncMock(return_value=[])), \
             patch.object(adv, "_dead_hour_items", new=AsyncMock(return_value=[])), \
             patch.object(adv, "_menu_dog_items", new=AsyncMock(return_value=[])):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert isinstance(out["items"], list) and out["items"][0]["category"] == "stock"
    assert "priority" in out["items"][0]

def test_compute_advisor_survives_a_failing_signal():
    async def boom(*a, **k):
        raise RuntimeError("db down")
    async def go():
        with patch.object(adv, "_low_stock_items", new=AsyncMock(side_effect=boom)), \
             patch.object(adv, "_unpaid_item", new=AsyncMock(return_value=[{"id":"payments:unpaid","category":"payments","impact_inr":500,"urgency":0.7,"confidence":0.8,"title":"t","action":None}])), \
             patch.object(adv, "_dead_hour_items", new=AsyncMock(return_value=[])), \
             patch.object(adv, "_menu_dog_items", new=AsyncMock(return_value=[])):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["items"] and out["items"][0]["category"] == "payments"  # the good signal still shows


from unittest.mock import patch as _patch, AsyncMock as _AM

def test_compute_advisor_includes_acknowledgments():
    async def go():
        with _patch.object(adv, "_low_stock_items", new=_AM(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             _patch.object(adv, "_unpaid_item", new=_AM(return_value=[])), \
             _patch.object(adv, "_dead_hour_items", new=_AM(return_value=[])), \
             _patch.object(adv, "_menu_dog_items", new=_AM(return_value=[])), \
             _patch.object(adv, "review_and_record", new=_AM(return_value={"acknowledgments": ["✅ Milk theek ho gaya"]})):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["acknowledgments"] == ["✅ Milk theek ho gaya"]
    assert out["items"][0]["category"] == "stock"

def test_compute_advisor_ledger_failure_does_not_sink_list():
    async def boom(*a, **k):
        raise RuntimeError("ledger down")
    async def go():
        with _patch.object(adv, "_low_stock_items", new=_AM(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             _patch.object(adv, "_unpaid_item", new=_AM(return_value=[])), \
             _patch.object(adv, "_dead_hour_items", new=_AM(return_value=[])), \
             _patch.object(adv, "_menu_dog_items", new=_AM(return_value=[])), \
             _patch.object(adv, "review_and_record", new=_AM(side_effect=boom)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["items"] and out["items"][0]["category"] == "stock"     # list survives
    assert out["acknowledgments"] == []


from unittest.mock import patch as _p2, AsyncMock as _AM2

def test_compute_advisor_attaches_awareness_from_profile():
    prof = {"spotSemantics": {"kind": "slot", "confidence": 0.71},
            "summary": "High-volume counter; spots as order-slots; peak 20:00.",
            "rhythm": {"peakWindows": [{"start": "20:00", "end": "21:00"}]}}
    async def go():
        with _p2.object(adv, "_low_stock_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_unpaid_item", new=_AM2(return_value=[])), \
             _p2.object(adv, "_dead_hour_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_menu_dog_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "review_and_record", new=_AM2(return_value={"acknowledgments": []})), \
             _p2.object(adv, "get_profile", new=_AM2(return_value=prof)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["awareness"]["kind"] == "slot"
    assert out["awareness"]["peak"] == "20:00"
    assert "counter" in out["awareness"]["summary"]

def test_compute_advisor_awareness_null_without_profile():
    async def go():
        with _p2.object(adv, "_low_stock_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_unpaid_item", new=_AM2(return_value=[])), \
             _p2.object(adv, "_dead_hour_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_menu_dog_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "review_and_record", new=_AM2(return_value={"acknowledgments": []})), \
             _p2.object(adv, "get_profile", new=_AM2(return_value=None)):
            return await adv.compute_advisor("r1")
    assert asyncio.run(go())["awareness"] is None

def test_compute_advisor_survives_profile_failure():
    async def boom(*a, **k):
        raise RuntimeError("profile down")
    async def go():
        with _p2.object(adv, "_low_stock_items", new=_AM2(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             _p2.object(adv, "_unpaid_item", new=_AM2(return_value=[])), \
             _p2.object(adv, "_dead_hour_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_menu_dog_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "review_and_record", new=_AM2(return_value={"acknowledgments": []})), \
             _p2.object(adv, "get_profile", new=_AM2(side_effect=boom)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["awareness"] is None and out["items"]      # list survives


from unittest.mock import patch as _p3, AsyncMock as _AM3

def test_compute_advisor_includes_predictive_gatherers():
    dep = [{"id":"depletion:i1","category":"depletion","impact_inr":300,"urgency":0.9,"confidence":0.7,"title":"Milk aaj khatam","action":None}]
    async def go():
        with _p3.object(adv, "_low_stock_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "_unpaid_item", new=_AM3(return_value=[])), \
             _p3.object(adv, "_dead_hour_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "_menu_dog_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "depletion_items", new=_AM3(return_value=dep)), \
             _p3.object(adv, "demand_forecast_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "review_and_record", new=_AM3(return_value={"acknowledgments": []})), \
             _p3.object(adv, "get_profile", new=_AM3(return_value=None)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert any(i["category"] == "depletion" for i in out["items"])

def test_compute_advisor_survives_predictive_failure():
    async def boom(*a, **k):
        raise RuntimeError("forecast down")
    async def go():
        with _p3.object(adv, "_low_stock_items", new=_AM3(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             _p3.object(adv, "_unpaid_item", new=_AM3(return_value=[])), \
             _p3.object(adv, "_dead_hour_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "_menu_dog_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "depletion_items", new=_AM3(side_effect=boom)), \
             _p3.object(adv, "demand_forecast_items", new=_AM3(side_effect=boom)), \
             _p3.object(adv, "review_and_record", new=_AM3(return_value={"acknowledgments": []})), \
             _p3.object(adv, "get_profile", new=_AM3(return_value=None)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["items"] and out["items"][0]["category"] == "stock"   # list survives a predictive failure
