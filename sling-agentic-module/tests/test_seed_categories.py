import asyncio
from unittest.mock import AsyncMock, MagicMock
from mongomock_motor import AsyncMongoMockClient
import scripts.seed_categories as sc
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


from unittest.mock import patch, AsyncMock, MagicMock
from scripts.seed_categories import seed_area_categories


def test_seed_area_categories_scrapes_each_checkpoints_and_skips_done():
    db = AsyncMongoMockClient()["restrobomb"]
    fake_rec = MagicMock()
    queries = []

    def fake_scrape(q, *a, **k):
        queries.append(q)
        return [fake_rec]

    async def go():
        with patch("scripts.seed_categories.google_scrape.scrape", side_effect=fake_scrape), \
             patch("scripts.seed_categories.is_promoted", return_value=False), \
             patch("scripts.seed_categories.find_matches", return_value=[[fake_rec]]), \
             patch("scripts.seed_categories.merge_records", return_value={"finderSlug": "x", "name": "X"}), \
             patch("scripts.seed_categories.upsert_restaurant", new=AsyncMock()):
            total = await seed_area_categories(db, "Mira Road East")
            assert total == len(CATEGORY_QUERIES)
            assert "ice cream in Mira Road East mumbai" in queries
            assert "street food in Mira Road East mumbai" in queries
            assert await _is_done(db, "Mira Road East", "ice cream")

            queries.clear()
            total2 = await seed_area_categories(db, "Mira Road East")
            assert total2 == 0
            assert queries == []

            queries.clear()
            total3 = await seed_area_categories(db, "Mira Road East", force=True)
            assert total3 == len(CATEGORY_QUERIES)
            assert len(queries) == len(CATEGORY_QUERIES)
    asyncio.run(go())


def test_luxury_queries_present_and_deduped():
    assert hasattr(sc, "LUXURY_QUERIES")
    q = sc.LUXURY_QUERIES
    assert len(q) >= 12
    assert len(q) == len(set(q))             # deduped
    for must in ("fine dining", "cocktail bar", "rooftop restaurant"):
        assert must in q


def test_slice_areas_are_the_four_belt():
    assert hasattr(sc, "SLICE_AREAS")
    s = sc.SLICE_AREAS
    assert any("Bandra" in a for a in s)
    assert any("Khar" in a for a in s)
    assert any("Juhu" in a for a in s)
    assert any("Powai" in a for a in s)


def test_seed_area_categories_skips_a_failed_scrape_without_aborting():
    db = AsyncMongoMockClient()["restrobomb"]

    def flaky(q, *a, **k):
        # exact "ice cream" category only — substring "in" would also catch
        # "ice cream cake", which CATEGORY_QUERIES also contains.
        if q == "ice cream in Mira Road East mumbai":
            raise RuntimeError("gosom boom")
        return [MagicMock()]

    async def go():
        with patch("scripts.seed_categories.google_scrape.scrape", side_effect=flaky), \
             patch("scripts.seed_categories.is_promoted", return_value=False), \
             patch("scripts.seed_categories.find_matches", return_value=[[MagicMock()]]), \
             patch("scripts.seed_categories.merge_records", return_value={"finderSlug": "y", "name": "Y"}), \
             patch("scripts.seed_categories.upsert_restaurant", new=AsyncMock()):
            total = await seed_area_categories(db, "Mira Road East")
        assert not await _is_done(db, "Mira Road East", "ice cream")   # failed → not checkpointed
        assert await _is_done(db, "Mira Road East", "dessert")          # others succeed
        assert total == len(CATEGORY_QUERIES) - 1
    asyncio.run(go())
