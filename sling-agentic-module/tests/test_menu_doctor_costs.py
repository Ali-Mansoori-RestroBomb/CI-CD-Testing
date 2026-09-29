"""menu_doctor's cost map reads Node's dish-costs endpoint on v2 outlets,
recipes.calculatedCost on legacy outlets (Slice 8a Task 18).

FakeDatabase/FakeCollection (tests/conftest.py) ignore filters, so these tests
prove *which collection/endpoint* is read, not the exact Mongo query.
"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

from bson import ObjectId

from src.orchestrator import menu_doctor as md
from tests.conftest import FAKE_RID, LoggingFakeDatabase


def _resp(status: int, payload: dict):
    r = MagicMock()
    r.status_code = status
    r.json.return_value = payload
    r.text = str(payload)
    return r


def _http_client(response):
    client = MagicMock()
    client.get = AsyncMock(return_value=response)
    cm = MagicMock()
    cm.__aenter__ = AsyncMock(return_value=client)
    cm.__aexit__ = AsyncMock(return_value=False)
    return cm, client


def test_v2_outlet_reads_dish_costs_from_node():
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}],
    })
    cm, client = _http_client(_resp(200, {"costs": {"m1": 20.0}}))

    async def go():
        with patch.object(md, "_get_db", return_value=db), \
                patch("src.orchestrator.menu_doctor.httpx.AsyncClient", return_value=cm):
            return await md._get_recipe_costs(FAKE_RID)

    result = asyncio.run(go())

    assert result == {"m1": 20.0}
    client.get.assert_awaited_once()
    url = client.get.await_args.args[0]
    assert url.endswith(f"/api/v1/internal/restaurants/{FAKE_RID}/dish-costs")
    # collection-access proof — a v2 outlet never touches the legacy recipes collection
    assert "recipes" not in db.accessed
    assert "recipes_v2" not in db.accessed


def test_v2_outlet_http_failure_is_fail_soft():
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}],
    })
    cm, _client = _http_client(_resp(500, {}))

    async def go():
        with patch.object(md, "_get_db", return_value=db), \
                patch("src.orchestrator.menu_doctor.httpx.AsyncClient", return_value=cm):
            return await md._get_recipe_costs(FAKE_RID)

    result = asyncio.run(go())

    assert result == {}


def test_v2_outlet_http_exception_is_fail_soft():
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID), "flags": {"inventoryV2": True}}],
    })
    client = MagicMock()
    client.get = AsyncMock(side_effect=RuntimeError("boom"))
    cm = MagicMock()
    cm.__aenter__ = AsyncMock(return_value=client)
    cm.__aexit__ = AsyncMock(return_value=False)

    async def go():
        with patch.object(md, "_get_db", return_value=db), \
                patch("src.orchestrator.menu_doctor.httpx.AsyncClient", return_value=cm):
            return await md._get_recipe_costs(FAKE_RID)

    result = asyncio.run(go())

    assert result == {}


def test_legacy_outlet_still_reads_recipes_calculated_cost():
    mid = ObjectId()
    db = LoggingFakeDatabase({
        "restaurants": [{"_id": ObjectId(FAKE_RID)}],  # no flags -> legacy
        "recipes": [{"menuItemId": mid, "calculatedCost": 15.5}],
    })

    async def go():
        with patch.object(md, "_get_db", return_value=db):
            return await md._get_recipe_costs(FAKE_RID)

    result = asyncio.run(go())

    assert result == {str(mid): 15.5}
    assert "recipes" in db.accessed
    assert "recipes_v2" not in db.accessed
