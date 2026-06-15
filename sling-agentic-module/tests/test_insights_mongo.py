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
