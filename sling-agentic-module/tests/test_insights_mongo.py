import pytest
from datetime import datetime, timezone, timedelta
from src.services.finder import analytics_store as A
from src.services.finder import insights


class FakeAgg:
    def __init__(self, docs): self.docs = docs
    async def to_list(self, length=None): return self.docs


class FakeColl:
    def __init__(self): self.docs = []
    def aggregate(self, pipeline, **k):
        return FakeAgg(getattr(self, "_agg_result", []))
    async def count_documents(self, q, **k):
        return getattr(self, "_count", 0)


class FakeDB:
    def __init__(self): self._c = {}
    def __getitem__(self, n): return self._c.setdefault(n, FakeColl())


@pytest.fixture
def fakedb(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(A, "_db", lambda: db)
    return db


@pytest.mark.asyncio
async def test_overview_shape(fakedb):
    fakedb[A.EVENTS]._agg_result = [{
        "dau": 5, "wau": 12, "mau": 30, "total_users": 30, "returning_users": 4,
        "sessions": 18, "avg_session_seconds": 90.0, "avg_searches_per_session": 3.2,
        "funnel": {"search": 40, "viewed": 25, "im_going": 3, "went": 1},
    }]
    out = await insights.overview(30)
    assert out["dau"] == 5 and out["funnel"]["viewed"] == 25 and out["days"] == 30


@pytest.mark.asyncio
async def test_overview_parses_real_facet_shape(fakedb):
    # The real Mongo $facet output nests each metric as a LIST (e.g. dau=[{"n":5}]).
    # overview_agg must PARSE this, not pass it through (the stub-passthrough guard
    # must only fire for the flat int-shaped test fixture).
    fakedb[A.EVENTS]._agg_result = [{
        "dau": [{"n": 5}], "wau": [{"n": 12}], "mau": [{"n": 30}],
        "total_users": [{"n": 30}], "returning": [{"n": 4}],
        "sessions": [{"sessions": 18, "avgLen": 90.0, "avgSearch": 3.2}],
        "funnel": [{"search": 40, "viewed": 25, "im_going": 3, "went": 1}],
    }]
    out = await insights.overview(30)
    assert out["dau"] == 5 and out["mau"] == 30 and out["returning_users"] == 4
    assert out["sessions"] == 18 and out["avg_searches_per_session"] == 3.2
    assert out["funnel"] == {"search": 40, "viewed": 25, "im_going": 3, "went": 1}
    assert "n" not in str(out["dau"])     # parsed to int, not raw [{"n":5}]


@pytest.mark.asyncio
async def test_view_count(fakedb):
    fakedb[A.EVENTS]._count = 17
    assert await insights.view_count(7) == 17


@pytest.mark.asyncio
async def test_restaurant_demand(fakedb):
    fakedb[A.EVENTS]._agg_result = [
        {"_id": "r1", "viewed": 10, "im_going": 2, "went": 1},
        {"_id": "r2", "viewed": 4, "im_going": 0, "went": 0},
    ]
    rows = await insights.restaurant_demand(30)
    assert rows[0]["restaurant_id"] == "r1" and rows[0]["viewed"] == 10


@pytest.mark.asyncio
async def test_demand_gap(fakedb):
    fakedb[A.RECLOG]._agg_result = [
        {"_id": {"area": "Bandra", "cuisine": "biryani"}, "searches": 8, "unmet": 3},
    ]
    rows = await insights.demand_gap(30)
    assert rows[0]["area"] == "Bandra" and rows[0]["cuisine"] == "biryani" and rows[0]["unmet"] == 3


@pytest.mark.asyncio
async def test_search_intel(fakedb):
    fakedb[A.RECLOG]._agg_result = [{
        "total": 50, "no_match": 5,
        "by_confidence": [{"_id": "public-only", "n": 40}],
        "by_language": [{"_id": "en", "n": 45}],
        "top_queries": [{"_id": "biryani", "n": 12}],
    }]
    out = await insights.search_intel(30)
    assert out["total"] == 50 and out["by_confidence"]["public-only"] == 40
    assert round(out["no_match_rate"], 2) == 0.10
