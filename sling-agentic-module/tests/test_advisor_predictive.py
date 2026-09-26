import asyncio
from datetime import datetime, timezone
from unittest.mock import patch, AsyncMock

from bson import ObjectId

from src.orchestrator import advisor_predictive as AP
from src.orchestrator.advisor_predictive import days_left, _build_depletion
from tests.conftest import FAKE_RID, FakeDatabase


class LoggingFakeDatabase(FakeDatabase):
    """FakeDatabase that records every collection name accessed via __getitem__."""

    def __init__(self, collections=None):
        super().__init__(collections)
        self.accessed: list[str] = []

    def __getitem__(self, name: str):
        self.accessed.append(name)
        return super().__getitem__(name)

def test_days_left():
    assert days_left(10, 5) == 2.0
    assert days_left(10, 0) is None      # no drain → unknown
    assert days_left(10, None) is None

def test_build_depletion_flags_soon_to_deplete_only():
    ingredients = [
        {"_id": "i1", "name": "Milk", "currentStock": 3, "unit": "litre"},   # drain 2/day → 1.5 days → FLAG
        {"_id": "i2", "name": "Rice", "currentStock": 50, "unit": "kg"},     # drain 2/day → 25 days → no
        {"_id": "i3", "name": "Paneer", "currentStock": 0, "unit": "kg"},    # already empty → reactive, skip
        {"_id": "i4", "name": "Salt", "currentStock": 5, "unit": "kg"},      # no drain data → skip
    ]
    drain = {"i1": 2.0, "i2": 2.0, "i3": 1.0}
    items = _build_depletion("r1", ingredients, drain, lead_days=2)
    assert len(items) == 1
    it = items[0]
    assert it["id"] == "depletion:i1" and it["category"] == "depletion"
    assert "Milk" in it["title"]
    assert it["action"]["tool"] == "tool_add_ingredient_stock"
    assert it["action"]["params"]["ingredient_id"] == "i1"
    assert it["action"]["params"]["quantity"] > 0        # ~a week of drain

def test_build_depletion_today_is_urgent():
    items = _build_depletion("r1", [{"_id": "i1", "name": "Milk", "currentStock": 1, "unit": "litre"}],
                             {"i1": 4.0}, lead_days=2)   # 0.25 days → today
    assert items[0]["urgency"] >= 0.9 and "aaj" in items[0]["title"].lower()

def test_depletion_items_gatherer():
    fetch = {"ingredients": [{"_id": "i1", "name": "Milk", "currentStock": 3, "unit": "litre"}],
             "drain_by_id": {"i1": 2.0}}
    async def go():
        with patch.object(AP, "_fetch_depletion", new=AsyncMock(return_value=fetch)):
            return await AP.depletion_items("r1")
    items = asyncio.run(go())
    assert len(items) == 1 and items[0]["category"] == "depletion"

def _fc(rows):
    return {"forecast": rows}

def test_demand_item_when_tomorrow_notably_busy():
    now = datetime(2026, 7, 9, 12, 0, tzinfo=timezone.utc)   # tomorrow = 2026-07-10
    rows = [{"date": "2026-07-09", "day": "Thu", "predicted_revenue": 5000, "confidence": "high"},
            {"date": "2026-07-10", "day": "Fri", "predicted_revenue": 9000, "confidence": "high"},
            {"date": "2026-07-11", "day": "Sat", "predicted_revenue": 4000, "confidence": "high"}]
    async def go():
        with patch.object(AP, "get_revenue_forecast", new=AsyncMock(return_value=_fc(rows))):
            return await AP.demand_forecast_items("r1", now=now)
    items = asyncio.run(go())
    assert len(items) == 1
    assert items[0]["category"] == "forecast" and "Fri" in items[0]["title"]
    assert items[0]["action"] is None                       # heads-up, no one-tap action

def test_demand_item_silent_when_tomorrow_normal():
    now = datetime(2026, 7, 9, 12, 0, tzinfo=timezone.utc)
    rows = [{"date": "2026-07-09", "day": "Thu", "predicted_revenue": 5000, "confidence": "high"},
            {"date": "2026-07-10", "day": "Fri", "predicted_revenue": 5200, "confidence": "high"}]
    async def go():
        with patch.object(AP, "get_revenue_forecast", new=AsyncMock(return_value=_fc(rows))):
            return await AP.demand_forecast_items("r1", now=now)
    assert asyncio.run(go()) == []                           # not notably busier → silent

def test_demand_item_silent_without_tomorrow_row():
    now = datetime(2026, 7, 9, 12, 0, tzinfo=timezone.utc)
    async def go():
        with patch.object(AP, "get_revenue_forecast", new=AsyncMock(return_value=_fc([]))):
            return await AP.demand_forecast_items("r1", now=now)
    assert asyncio.run(go()) == []


def test_fetch_depletion_reads_v2_when_flag_set():
    now = datetime(2026, 7, 9, tzinfo=timezone.utc)
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}],
        "ingredients_v2": [{"_id": ObjectId(), "name": "Milk", "stock": 3, "unit": "litre", "par": 5}],
        "stocklogs_v2": [],
        "ingredients": [],
        "stocklogs": [],
    })
    async def go():
        with patch.object(AP, "_get_db", return_value=db):
            return await AP._fetch_depletion(FAKE_RID, now)
    data = asyncio.run(go())
    assert data["ingredients"][0]["name"] == "Milk"
    assert data["ingredients"][0]["currentStock"] == 3
    assert "ingredients" not in db.accessed
    assert "stocklogs" not in db.accessed
    assert "ingredients_v2" in db.accessed
    assert "stocklogs_v2" in db.accessed


def test_fetch_depletion_reads_legacy_when_flag_false():
    now = datetime(2026, 7, 9, tzinfo=timezone.utc)
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID)}],
        "ingredients": [{"_id": ObjectId(), "name": "Milk", "currentStock": 3, "unit": "litre", "minimumStock": 5}],
        "stocklogs": [],
        "ingredients_v2": [],
        "stocklogs_v2": [],
    })
    async def go():
        with patch.object(AP, "_get_db", return_value=db):
            return await AP._fetch_depletion(FAKE_RID, now)
    data = asyncio.run(go())
    assert data["ingredients"][0]["name"] == "Milk"
    assert "ingredients_v2" not in db.accessed
    assert "stocklogs_v2" not in db.accessed
    assert "ingredients" in db.accessed
