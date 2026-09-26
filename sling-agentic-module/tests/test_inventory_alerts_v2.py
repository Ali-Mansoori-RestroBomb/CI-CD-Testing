"""inventory_alerts reads v2 collections on v2 outlets, legacy collections otherwise (Slice 8a S12).

FakeDatabase/FakeCollection (tests/conftest.py) ignore filters and pipelines, so these tests
prove *which collection* is read (via the access-logging wrapper below) and how the result is
shaped — not the Mongo query itself.
"""

import asyncio
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from unittest.mock import patch

from src.orchestrator import inventory_alerts as ia
from tests.conftest import FAKE_RID, FakeDatabase


class LoggingFakeDatabase(FakeDatabase):
    """FakeDatabase that records every collection name accessed via __getitem__."""

    def __init__(self, collections=None):
        super().__init__(collections)
        self.accessed: list[str] = []

    def __getitem__(self, name: str):
        self.accessed.append(name)
        return super().__getitem__(name)


def test_low_stock_reads_v2_when_flag_set():
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "name": "X", "flags": {"inventoryV2": True}}],
        "ingredients_v2": [{"_id": ObjectId(), "name": "Milk", "stock": 1, "par": 10, "unit": "litre",
                             "cost": 60, "isActive": True}],
        "ingredients": [],
    })

    async def go():
        with patch.object(ia, "_get_db", return_value=db):
            return await ia.compute_inventory_alerts(FAKE_RID, generate_actions=False)

    result = asyncio.run(go())
    low = result["low_stock"]
    assert len(low) == 1
    assert low[0]["name"] == "Milk"
    assert low[0]["current_stock"] == 1
    # collection-access proof — legacy "ingredients" must not be touched on a v2 outlet
    assert "ingredients" not in db.accessed
    assert "ingredients_v2" in db.accessed

    lines = ia.format_inventory_warnings_for_pulse(result)
    assert any("Milk" in line for line in lines)


def test_low_stock_reads_legacy_when_flag_false():
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "name": "X"}],
        "ingredients": [{"_id": ObjectId(), "name": "Sugar", "currentStock": 1, "minimumStock": 10,
                          "unit": "kg", "costPerUnit": 40, "isActive": True}],
        "ingredients_v2": [],
    })

    async def go():
        with patch.object(ia, "_get_db", return_value=db):
            return await ia.compute_inventory_alerts(FAKE_RID, generate_actions=False)

    result = asyncio.run(go())
    low = result["low_stock"]
    assert len(low) == 1
    assert low[0]["name"] == "Sugar"
    assert "ingredients_v2" not in db.accessed
    assert "ingredients" in db.accessed


def test_expiring_reads_v2_when_flag_set():
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    expiry = now + timedelta(days=1)
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "name": "X", "flags": {"inventoryV2": True}}],
        "ingredients_v2": [{"_id": ObjectId(), "name": "Cream", "stock": 2, "expiryDate": expiry,
                             "unit": "litre", "cost": 80, "isActive": True}],
        "ingredients": [],
    })

    async def go():
        with patch.object(ia, "_get_db", return_value=db):
            return await ia.compute_inventory_alerts(FAKE_RID, generate_actions=False)

    result = asyncio.run(go())
    expiring = result["expiring"]
    assert len(expiring) == 1
    assert expiring[0]["name"] == "Cream"
    assert "ingredients" not in db.accessed
    assert "ingredients_v2" in db.accessed
