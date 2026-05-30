import asyncio
from unittest.mock import AsyncMock, MagicMock
from scripts.seed_categories import (
    CATEGORY_QUERIES, PILOT_AREAS, _is_done, _mark_done,
)


def test_category_and_pilot_constants():
    # headline gaps must be present
    for c in ["ice cream", "dessert", "falooda", "street food", "chaat", "coffee shop"]:
        assert c in CATEGORY_QUERIES
    # adequately-covered types must NOT be re-scraped
    for c in ["bar", "burger", "seafood"]:
        assert c not in CATEGORY_QUERIES
    # pilot covers MMR + dense
    assert "Mira Road East" in PILOT_AREAS
    assert "Bandra West" in PILOT_AREAS


def test_checkpoint_roundtrip():
    # Use a simple in-memory dict to simulate MongoDB for this test
    runs = {}

    class MockCollection:
        async def find_one(self, query):
            key = (query["area"], query["category"])
            return runs.get(key)

        async def update_one(self, query, update, upsert=False):
            key = (query["area"], query["category"])
            if "$set" in update:
                runs[key] = update["$set"]

    class MockDB:
        def __getitem__(self, name):
            if name == "finder_ingest_runs":
                return MockCollection()
            raise KeyError(name)

    db = MockDB()

    async def go():
        assert not await _is_done(db, "Mira Road", "ice cream")
        await _mark_done(db, "Mira Road", "ice cream", 5)
        assert await _is_done(db, "Mira Road", "ice cream")
        assert not await _is_done(db, "Mira Road", "dessert")   # different category
        assert not await _is_done(db, "Bandra West", "ice cream")  # different area
    asyncio.run(go())
