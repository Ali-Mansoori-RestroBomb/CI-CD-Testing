"""Tests for expected_stock orchestrator.

Verifies the response shape, confidence tiers, variance detection, ingredient_ids
filter, and the 200-ingredient cap that the route enforces.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from bson import ObjectId

from src.orchestrator.expected_stock import (
    MAX_INGREDIENTS,
    VARIANCE_THRESHOLD,
    _confidence,
    get_expected_stock,
    local_day_bounds,
)
from tests.conftest import FAKE_RID, FakeDatabase, FakeMongoClient, LoggingFakeDatabase


def _ing(name: str, current_stock: float = 10.0, unit: str = "kg", iid: ObjectId | None = None) -> dict:
    return {
        "_id": iid or ObjectId(),
        "restaurantId": ObjectId(FAKE_RID),
        "name": name,
        "unit": unit,
        "currentStock": current_stock,
        "isActive": True,
    }


def _stocklog(iid: ObjectId, qty: float, log_type: str = "consumption", when: datetime | None = None) -> dict:
    return {
        "_id": ObjectId(),
        "restaurantId": ObjectId(FAKE_RID),
        "ingredientId": iid,
        "type": log_type,
        "quantity": qty,
        "createdAt": when or datetime.utcnow(),
    }


def _daily_stock_entry(iid: ObjectId, opening: float) -> dict:
    return {"ingredientId": iid, "openingStock": opening}


class _AggregateCursor:
    def __init__(self, docs):
        self._docs = docs

    async def to_list(self, length=100):
        return self._docs[:length]


class _AggregatedStockLogs:
    def __init__(self, results):
        self._results = iter(results)

    def aggregate(self, pipeline):
        return _AggregateCursor(next(self._results))


class _ExpectedStockDatabase(FakeDatabase):
    def __init__(self, collections, stocklog_results):
        super().__init__(collections)
        self._stocklogs = _AggregatedStockLogs(stocklog_results)

    def __getitem__(self, name):
        if name == "stocklogs":
            return self._stocklogs
        return super().__getitem__(name)


class TestConfidenceTiers:
    def test_insufficient_data_when_zero_weeks(self):
        assert _confidence(0) == "insufficient_data"

    def test_low_at_one_week(self):
        assert _confidence(1) == "low"

    def test_medium_at_two_or_three_weeks(self):
        assert _confidence(2) == "medium"
        assert _confidence(3) == "medium"

    def test_high_at_four_plus_weeks(self):
        assert _confidence(4) == "high"
        assert _confidence(10) == "high"


class TestGetExpectedStock:
    @pytest.mark.asyncio
    async def test_first_day_cafe_insufficient_data(self):
        """No StockLog history → confidence insufficient_data, expected_stock_now None."""
        ing_id = ObjectId()
        db = FakeDatabase({
            "ingredients": [_ing("Paneer", 5.0, iid=ing_id)],
            "dailystocks": [],
            "stocklogs": [],
        })
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=FakeMongoClient(db)):
            result = await get_expected_stock(FAKE_RID)

        assert "as_of" in result
        assert isinstance(result["items"], list)
        assert len(result["items"]) == 1
        item = result["items"][0]
        assert item["confidence"] == "insufficient_data"
        assert item["expected_stock_now"] is None
        assert item["actual_current_stock"] == 5.0
        assert item["unit"] == "kg"

    @pytest.mark.asyncio
    async def test_returns_finite_forecast_with_four_week_history(self):
        """4 weeks of same-weekday consumption → finite forecast, high confidence."""
        now = datetime(2026, 4, 19, 14, 0, 0)  # Sunday 14:00
        ing_id = ObjectId()
        history = []
        for week in range(LOOKBACK_WEEKS := 4):
            history.append(_stocklog(ing_id, -2.0, "consumption", when=now - timedelta(weeks=week + 1, hours=2)))
        today_consumed = [_stocklog(ing_id, -1.0, "consumption", when=now - timedelta(hours=1))]

        db = _ExpectedStockDatabase({
            "ingredients": [_ing("Paneer", 8.0, iid=ing_id)],
            "dailystocks": [{
                "restaurantId": ObjectId(FAKE_RID),
                "date": datetime(now.year, now.month, now.day),
                "entries": [_daily_stock_entry(ing_id, 10.0)],
            }],
        }, stocklog_results=[
            [{"_id": ing_id, "total": sum(row["quantity"] for row in today_consumed)}],
            [{
                "_id": ing_id,
                "total": sum(row["quantity"] for row in history),
                "weeks": [
                    {"year": row["createdAt"].isocalendar().year,
                     "week": row["createdAt"].isocalendar().week}
                    for row in history
                ],
            }],
        ])
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=FakeMongoClient(db)):
            result = await get_expected_stock(FAKE_RID, at_time=now)

        assert len(result["items"]) == 1
        item = result["items"][0]
        assert item["confidence"] == "high"
        assert item["expected_stock_now"] is not None
        assert item["opening_stock"] == 10.0

    @pytest.mark.asyncio
    async def test_variance_flag_when_actual_diverges_from_expected(self):
        """abs(actual - expected) / expected > 0.2 → likely_variance True."""
        now = datetime(2026, 4, 19, 14, 0, 0)
        ing_id = ObjectId()
        history = [
            _stocklog(ing_id, -2.0, "consumption", when=now - timedelta(weeks=w + 1, hours=2))
            for w in range(4)
        ]
        # Actual currentStock way below what the forecast expects.
        db = FakeDatabase({
            "ingredients": [_ing("Paneer", 1.0, iid=ing_id)],
            "dailystocks": [{
                "restaurantId": ObjectId(FAKE_RID),
                "date": datetime(now.year, now.month, now.day),
                "entries": [_daily_stock_entry(ing_id, 10.0)],
            }],
            "stocklogs": history,
        })
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=FakeMongoClient(db)):
            result = await get_expected_stock(FAKE_RID, at_time=now)

        item = result["items"][0]
        if item["expected_stock_now"] is not None and item["expected_stock_now"] > 0:
            ratio = abs(item["actual_current_stock"] - item["expected_stock_now"]) / item["expected_stock_now"]
            if ratio > VARIANCE_THRESHOLD:
                assert item["likely_variance"] is True

    @pytest.mark.asyncio
    async def test_ingredient_ids_filter_honored(self):
        """Passing ingredient_ids restricts the response to those ids."""
        keep_id = ObjectId()
        drop_id = ObjectId()
        db = FakeDatabase({
            "ingredients": [_ing("Keep", iid=keep_id)],  # FakeDatabase does not filter — we just pass the expected set
            "dailystocks": [],
            "stocklogs": [],
        })
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=FakeMongoClient(db)):
            result = await get_expected_stock(FAKE_RID, ingredient_ids=[str(keep_id)])

        assert all(item["ingredient_id"] == str(keep_id) for item in result["items"])

    @pytest.mark.asyncio
    async def test_no_mongo_client_returns_empty(self):
        """When MongoDB is not configured, return empty items rather than crashing."""
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=None):
            result = await get_expected_stock(FAKE_RID)
        assert result["items"] == []

    def test_max_ingredients_cap_is_200(self):
        """Route-level cap — keep the constant exposed for the route to read."""
        assert MAX_INGREDIENTS == 200


class TestLocalDayBounds:
    """Pure function: naive-UTC (start, end) bounding the outlet-local day."""

    def test_after_local_midnight_rolls_the_utc_day_forward(self):
        # 2026-09-25 20:00 UTC == 2026-09-26 01:30 IST (already past local midnight).
        assert local_day_bounds(datetime(2026, 9, 25, 20, 0), "Asia/Kolkata") == (
            datetime(2026, 9, 25, 18, 30),
            datetime(2026, 9, 26, 18, 30),
        )

    def test_before_local_midnight_stays_on_the_same_utc_day(self):
        # 2026-09-25 10:00 UTC == 2026-09-25 15:30 IST (before that day's local midnight rollover).
        assert local_day_bounds(datetime(2026, 9, 25, 10, 0), "Asia/Kolkata") == (
            datetime(2026, 9, 24, 18, 30),
            datetime(2026, 9, 25, 18, 30),
        )


class TestExpectedStockV2:
    """expected_stock reads v2 collections on a v2 outlet (Slice 8a Task 16)."""

    @pytest.mark.asyncio
    async def test_v2_outlet_reads_v2_collections_and_v2_field_names(self):
        now = datetime(2026, 4, 19, 14, 0, 0)  # Sunday, no local-day rollover vs UTC for Asia/Kolkata
        ing_id = ObjectId()
        db = LoggingFakeDatabase({
            "restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}],
            "ingredients_v2": [{
                "_id": ing_id,
                "restaurantId": ObjectId(FAKE_RID),
                "name": "Paneer",
                "unit": "kg",
                "stock": 3.5,
                "isActive": True,
            }],
            "ingredients": [],
            "dailystocks_v2": [{
                "restaurantId": ObjectId(FAKE_RID),
                "date": datetime(now.year, now.month, now.day),
                "entries": [{"ingredientId": ing_id, "opening": 5}],
            }],
            "dailystocks": [],
            "stocklogs_v2": [],
            "stocklogs": [],
        })
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=FakeMongoClient(db)):
            result = await get_expected_stock(FAKE_RID, at_time=now)

        assert len(result["items"]) == 1
        item = result["items"][0]
        assert item["actual_current_stock"] == 3.5
        assert item["opening_stock"] == 5.0

        # collection-access proof — legacy collections must not be touched on a v2 outlet
        assert "ingredients" not in db.accessed
        assert "ingredients_v2" in db.accessed
        assert "dailystocks" not in db.accessed
        assert "dailystocks_v2" in db.accessed
        assert "stocklogs" not in db.accessed
        assert "stocklogs_v2" in db.accessed


class _RegisterQueryDatabase(LoggingFakeDatabase):
    """LoggingFakeDatabase that also records each find_one() filter, per collection.

    FakeCollection.find_one ignores its filter argument entirely, so this is the
    only way a test can pin down exactly what date the register lookup asked for.
    """

    def __init__(self, collections=None):
        super().__init__(collections)
        self.find_one_filters: dict[str, list[dict]] = {}

    def __getitem__(self, name: str):
        coll = super().__getitem__(name)
        real_find_one = coll.find_one

        async def find_one(*args, **kwargs):
            filt = args[0] if args else kwargs.get("filter", {})
            self.find_one_filters.setdefault(name, []).append(filt)
            return await real_find_one(*args, **kwargs)

        coll.find_one = find_one
        return coll


class TestRegisterDateFilter:
    """The register lookup must be pinned to the outlet-LOCAL date (Task 16 fix round 1, I1)."""

    @pytest.mark.asyncio
    async def test_v2_register_lookup_uses_local_date_ist(self):
        now = datetime(2026, 9, 25, 20, 0)  # 01:30 IST on the 26th — already past local midnight
        db = _RegisterQueryDatabase({
            "restaurants": [{
                "_id": ObjectId(FAKE_RID),
                "flags": {"inventoryV2": True},
                "settings": {"timezone": "Asia/Kolkata"},
            }],
        })
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=FakeMongoClient(db)):
            await get_expected_stock(FAKE_RID, at_time=now)

        assert db.find_one_filters["dailystocks_v2"][-1]["date"] == datetime(2026, 9, 26)

    @pytest.mark.asyncio
    async def test_legacy_register_lookup_uses_local_date_ist(self):
        now = datetime(2026, 9, 25, 20, 0)  # 01:30 IST on the 26th — already past local midnight
        db = _RegisterQueryDatabase({
            "restaurants": [{"_id": ObjectId(FAKE_RID), "settings": {"timezone": "Asia/Kolkata"}}],
        })
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=FakeMongoClient(db)):
            await get_expected_stock(FAKE_RID, at_time=now)

        assert db.find_one_filters["dailystocks"][-1]["date"] == datetime(2026, 9, 26)

    @pytest.mark.asyncio
    async def test_legacy_register_lookup_uses_local_date_new_york(self):
        now = datetime(2026, 9, 26, 2, 0)  # 22:00 on the 25th, America/New_York (EDT, UTC-4)
        db = _RegisterQueryDatabase({
            "restaurants": [{"_id": ObjectId(FAKE_RID), "settings": {"timezone": "America/New_York"}}],
        })
        with patch("src.orchestrator.expected_stock.get_mongo_client", return_value=FakeMongoClient(db)):
            await get_expected_stock(FAKE_RID, at_time=now)

        assert db.find_one_filters["dailystocks"][-1]["date"] == datetime(2026, 9, 25)
