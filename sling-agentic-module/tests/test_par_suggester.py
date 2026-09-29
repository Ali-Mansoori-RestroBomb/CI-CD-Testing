"""Tests for par_suggester orchestrator.

Covers the core math (ceil(avg * lead * 1.2)), the MIN_DAYS_OF_DATA skip rule,
supplier lead-time lookup with fallback, and the no-mongo safety case.
"""

from __future__ import annotations

import asyncio
import math
from datetime import datetime, timedelta
from unittest.mock import patch

import pytest
from bson import ObjectId

from src.orchestrator.par_suggester import (
    DEFAULT_LEAD_TIME_DAYS,
    LOOKBACK_DAYS,
    MIN_DAYS_OF_DATA,
    SAFETY_PCT,
    _compute_par,
    compute_and_store_par_suggestions,
)
from tests.conftest import FAKE_RID


class _Cursor:
    def __init__(self, docs):
        self._docs = docs

    async def to_list(self, length=1000):
        return list(self._docs[:length])


class _Collection:
    """Routes aggregate/find/find_one/bulk_write calls to pre-seeded results.

    `aggregate_rows` and `find_rows` hold the docs returned for this test run.
    `find_one_doc` is the single doc returned by `find_one` (e.g. the
    restaurant doc `is_inventory_v2` reads `flags.inventoryV2` from).
    `bulk_ops` captures every UpdateOne issued by par_suggester so we can assert
    the computed value.
    """

    def __init__(self, aggregate_rows=None, find_rows=None, bulk_ops=None, find_one_doc=None):
        self._agg = aggregate_rows or []
        self._find = find_rows or []
        self._find_one_doc = find_one_doc
        self.bulk_ops = bulk_ops if bulk_ops is not None else []

    def aggregate(self, pipeline, **kwargs):
        return _Cursor(self._agg)

    def find(self, *args, **kwargs):
        return _Cursor(self._find)

    async def find_one(self, *args, **kwargs):
        return self._find_one_doc

    async def bulk_write(self, ops, ordered=False):
        self.bulk_ops.extend(ops)
        return None


class _Database:
    def __init__(self, cols):
        self._cols = cols

    def __getitem__(self, name):
        # A real Mongo db handle never KeyErrors for an unlisted collection
        # name — it just returns an (empty) handle. Match that so a test only
        # needs to seed the collections it cares about.
        return self._cols.get(name) or _Collection()


class _Client:
    def __init__(self, db):
        self._db = db

    def get_default_database(self):
        return self._db


class TestComputePar:
    def test_ceil_with_buffer(self):
        assert _compute_par(2.0, 2.0) == math.ceil(2.0 * 2.0 * (1 + SAFETY_PCT))  # 5

    def test_floor_never_zero(self):
        """Even tiny usage should give at least 1 unit of par."""
        assert _compute_par(0.1, 1.0) >= 1

    def test_scales_with_lead_time(self):
        near = _compute_par(5.0, 1.0)
        far = _compute_par(5.0, 7.0)
        assert far > near


class TestComputeAndStore:
    def _build(self, *, stocklogs_agg, ingredients, suppliers=None, bulk_ops=None):
        cols = {
            "stocklogs": _Collection(aggregate_rows=stocklogs_agg),
            "ingredients": _Collection(find_rows=ingredients, bulk_ops=bulk_ops),
            "suppliers": _Collection(find_rows=suppliers or []),
        }
        return _Database(cols)

    @pytest.mark.asyncio
    async def test_skips_when_history_below_min_days(self):
        """< MIN_DAYS_OF_DATA distinct days → skipped, no bulk_write for this ingredient."""
        ing_id = ObjectId()
        bulk_ops = []
        db = self._build(
            stocklogs_agg=[{
                "_id": ing_id,
                "total_abs": 10.0,
                "days": [f"2026-04-{d:02d}" for d in range(1, MIN_DAYS_OF_DATA)],  # MIN-1 days
            }],
            ingredients=[{"_id": ing_id, "supplierId": None}],
            bulk_ops=bulk_ops,
        )
        with patch(
            "src.orchestrator.par_suggester.get_mongo_client",
            return_value=_Client(db),
        ):
            result = await compute_and_store_par_suggestions(FAKE_RID)

        assert result == {"updated": 0, "skipped": 1}
        assert bulk_ops == []

    @pytest.mark.asyncio
    async def test_uses_default_lead_time_when_no_supplier(self):
        ing_id = ObjectId()
        bulk_ops = []
        # 28 distinct days, 56 units total → avg 2/day.
        db = self._build(
            stocklogs_agg=[{
                "_id": ing_id,
                "total_abs": 56.0,
                "days": [f"2026-03-{d:02d}" for d in range(1, LOOKBACK_DAYS + 1)],
            }],
            ingredients=[{"_id": ing_id, "supplierId": None}],
            bulk_ops=bulk_ops,
        )
        with patch(
            "src.orchestrator.par_suggester.get_mongo_client",
            return_value=_Client(db),
        ):
            result = await compute_and_store_par_suggestions(FAKE_RID)

        assert result["updated"] == 1
        assert len(bulk_ops) == 1
        update = bulk_ops[0]._doc["$set"]
        expected = math.ceil(2.0 * DEFAULT_LEAD_TIME_DAYS * (1 + SAFETY_PCT))
        assert update["suggestedMinimumStock"] == expected
        assert "avg 2.00/day" in update["suggestedMinimumStockBasis"]

    @pytest.mark.asyncio
    async def test_uses_supplier_lead_time_when_available(self):
        ing_id = ObjectId()
        sup_id = ObjectId()
        bulk_ops = []
        db = self._build(
            stocklogs_agg=[{
                "_id": ing_id,
                "total_abs": 56.0,
                "days": [f"2026-03-{d:02d}" for d in range(1, LOOKBACK_DAYS + 1)],
            }],
            ingredients=[{"_id": ing_id, "supplierId": sup_id}],
            suppliers=[{"_id": sup_id, "leadTimeDays": 7}],
            bulk_ops=bulk_ops,
        )
        with patch(
            "src.orchestrator.par_suggester.get_mongo_client",
            return_value=_Client(db),
        ):
            await compute_and_store_par_suggestions(FAKE_RID)

        update = bulk_ops[0]._doc["$set"]
        expected = math.ceil(2.0 * 7.0 * (1 + SAFETY_PCT))  # 17
        assert update["suggestedMinimumStock"] == expected

    @pytest.mark.asyncio
    async def test_no_mongo_returns_zero(self):
        with patch(
            "src.orchestrator.par_suggester.get_mongo_client",
            return_value=None,
        ):
            result = await compute_and_store_par_suggestions(FAKE_RID)
        assert result == {"updated": 0, "skipped": 0}


class TestComputeAndStoreV2:
    """v2 outlets (flags.inventoryV2 true) read/write ingredients_v2 + stocklogs_v2
    with the v2 field names; legacy `ingredients`/`stocklogs` must stay untouched."""

    @pytest.mark.asyncio
    async def test_v2_outlet_writes_suggested_par_to_ingredients_v2(self):
        ing_id = ObjectId()
        v2_bulk_ops = []
        legacy_bulk_ops = []
        # 28 distinct days, 56 units total → avg 2/day (same fixture shape as
        # the legacy default-lead-time test above).
        cols = {
            "restaurants": _Collection(find_one_doc={"flags": {"inventoryV2": True}}),
            "stocklogs_v2": _Collection(aggregate_rows=[{
                "_id": ing_id,
                "total_abs": 56.0,
                "days": [f"2026-03-{d:02d}" for d in range(1, LOOKBACK_DAYS + 1)],
            }]),
            "ingredients_v2": _Collection(
                find_rows=[{"_id": ing_id, "supplierId": None}],
                bulk_ops=v2_bulk_ops,
            ),
            "suppliers": _Collection(find_rows=[]),
            # Legacy collections present but must never be touched for a v2 outlet.
            "ingredients": _Collection(bulk_ops=legacy_bulk_ops),
            "stocklogs": _Collection(aggregate_rows=[{
                "_id": ing_id,
                "total_abs": 999.0,
                "days": [f"2099-01-{d:02d}" for d in range(1, LOOKBACK_DAYS + 1)],
            }]),
        }
        db = _Database(cols)
        with patch(
            "src.orchestrator.par_suggester.get_mongo_client",
            return_value=_Client(db),
        ):
            result = await compute_and_store_par_suggestions(FAKE_RID)

        assert result["updated"] == 1
        assert len(v2_bulk_ops) == 1
        update = v2_bulk_ops[0]._doc["$set"]
        assert set(update.keys()) == {"suggestedPar", "suggestedParAt", "suggestedParBasis"}
        expected = math.ceil(2.0 * DEFAULT_LEAD_TIME_DAYS * (1 + SAFETY_PCT))
        assert update["suggestedPar"] == expected
        assert isinstance(update["suggestedParBasis"], str)

        # Legacy collections were never written.
        assert legacy_bulk_ops == []

    @pytest.mark.asyncio
    async def test_legacy_outlet_writes_nothing_to_ingredients_v2(self):
        """Sanity check for the inverse: a legacy outlet (no flags.inventoryV2)
        never touches the v2 collections."""
        ing_id = ObjectId()
        legacy_bulk_ops = []
        v2_bulk_ops = []
        cols = {
            "restaurants": _Collection(find_one_doc={}),
            "stocklogs": _Collection(aggregate_rows=[{
                "_id": ing_id,
                "total_abs": 56.0,
                "days": [f"2026-03-{d:02d}" for d in range(1, LOOKBACK_DAYS + 1)],
            }]),
            "ingredients": _Collection(
                find_rows=[{"_id": ing_id, "supplierId": None}],
                bulk_ops=legacy_bulk_ops,
            ),
            "suppliers": _Collection(find_rows=[]),
            "ingredients_v2": _Collection(bulk_ops=v2_bulk_ops),
        }
        db = _Database(cols)
        with patch(
            "src.orchestrator.par_suggester.get_mongo_client",
            return_value=_Client(db),
        ):
            result = await compute_and_store_par_suggestions(FAKE_RID)

        assert result["updated"] == 1
        assert len(legacy_bulk_ops) == 1
        update = legacy_bulk_ops[0]._doc["$set"]
        assert set(update.keys()) == {
            "suggestedMinimumStock",
            "suggestedMinimumStockAt",
            "suggestedMinimumStockBasis",
        }
        assert v2_bulk_ops == []
