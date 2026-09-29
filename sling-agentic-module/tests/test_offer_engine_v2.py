"""offer_engine's expiring-stock trigger reads v2 ingredients + v2 (item-scope)
recipes on v2 outlets, legacy collections otherwise (Slice 8a Task 18).

FakeDatabase/FakeCollection (tests/conftest.py) ignore filters, so these tests
prove *which collection* is read and how the result is shaped — not the query.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from bson import ObjectId

from src.orchestrator import offer_engine as oe
from tests.conftest import FAKE_RID, LoggingFakeDatabase


def _soon():
    return datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=1)


def test_v2_outlet_links_expiring_ingredient_via_item_scope_recipe():
    ing_id = ObjectId()
    menu_id = ObjectId()
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}],
        "ingredients_v2": [{"_id": ing_id, "name": "Milk", "expiryDate": _soon()}],
        "ingredients": [],
        "recipes_v2": [{"scope": "item", "match": str(menu_id), "lines": [{"ingredientId": ing_id}]}],
        "recipes": [],
        "menuitems": [{"_id": menu_id, "name": "Latte", "price": 120, "isAvailable": True}],
    })

    async def go():
        from unittest.mock import patch
        with patch.object(oe, "_get_db", return_value=db):
            return await oe._check_expiring_stock_trigger(FAKE_RID)

    items, context = asyncio.run(go())

    assert items == [{"id": str(menu_id), "name": "Latte", "price": 120.0}]
    assert context["expiring_count"] == 1
    # collection-access proof — a v2 outlet never touches the legacy collections
    assert "ingredients" not in db.accessed
    assert "ingredients_v2" in db.accessed
    assert "recipes" not in db.accessed
    assert "recipes_v2" in db.accessed


def test_v2_outlet_skips_non_objectid_match():
    ing_id = ObjectId()
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}],
        "ingredients_v2": [{"_id": ing_id, "name": "Milk", "expiryDate": _soon()}],
        "ingredients": [],
        "recipes_v2": [{"scope": "item", "match": "not-an-object-id", "lines": [{"ingredientId": ing_id}]}],
        "recipes": [],
        "menuitems": [],
    })

    async def go():
        from unittest.mock import patch
        with patch.object(oe, "_get_db", return_value=db):
            return await oe._check_expiring_stock_trigger(FAKE_RID)

    items, _context = asyncio.run(go())

    # no valid menu item id resolved -> falls through to the ingredient fallback
    assert items == [{"id": str(ing_id), "name": "Milk", "price": 0}]


def test_legacy_outlet_still_reads_legacy_ingredients_and_recipes():
    ing_id = ObjectId()
    menu_id = ObjectId()
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID)}],  # no flags -> legacy
        "ingredients": [{"_id": ing_id, "name": "Milk", "expiryDate": _soon()}],
        "ingredients_v2": [],
        "recipes": [{"menuItemId": menu_id, "ingredients": [{"ingredientId": ing_id}]}],
        "recipes_v2": [],
        "menuitems": [{"_id": menu_id, "name": "Latte", "price": 120, "isAvailable": True}],
    })

    async def go():
        from unittest.mock import patch
        with patch.object(oe, "_get_db", return_value=db):
            return await oe._check_expiring_stock_trigger(FAKE_RID)

    items, context = asyncio.run(go())

    assert items == [{"id": str(menu_id), "name": "Latte", "price": 120.0}]
    assert context["expiring_count"] == 1
    assert "ingredients_v2" not in db.accessed
    assert "ingredients" in db.accessed
    assert "recipes_v2" not in db.accessed
    assert "recipes" in db.accessed
