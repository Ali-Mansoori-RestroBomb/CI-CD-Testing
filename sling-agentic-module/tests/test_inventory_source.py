"""inventory_source — legacy vs v2 collection map, keyed off flags.inventoryV2 (Slice 8a S12)."""

import asyncio

from bson import ObjectId

from src.orchestrator import inventory_source as isrc
from tests.conftest import FAKE_RID, FakeDatabase


def test_flag_true_returns_v2():
    db = FakeDatabase({"restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}]})

    async def go():
        return await isrc.inventory_source(db, FAKE_RID)

    assert asyncio.run(go()) == isrc.V2


def test_flag_false_returns_legacy():
    db = FakeDatabase({"restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": False}}]})

    async def go():
        return await isrc.inventory_source(db, FAKE_RID)

    assert asyncio.run(go()) == isrc.LEGACY


def test_flag_missing_returns_legacy():
    db = FakeDatabase({"restaurants": [{"_id": ObjectId(FAKE_RID)}]})

    async def go():
        return await isrc.inventory_source(db, FAKE_RID)

    assert asyncio.run(go()) == isrc.LEGACY


def test_no_restaurant_returns_legacy():
    db = FakeDatabase({"restaurants": []})

    async def go():
        return await isrc.inventory_source(db, FAKE_RID)

    assert asyncio.run(go()) == isrc.LEGACY


def test_truthy_non_boolean_flag_is_not_v2():
    # Mirrors Node's isInventoryV2 (flags.inventoryV2 === true) — only boolean True counts.
    db = FakeDatabase({"restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": "true"}}]})

    async def go():
        return await isrc.is_inventory_v2(db, FAKE_RID)

    assert asyncio.run(go()) is False
