import pytest
from src.services.finder import analytics_store as A


class FakeColl:
    def __init__(self): self.docs = []
    async def update_one(self, flt, update, upsert=False):
        for d in self.docs:
            if all(d.get(k) == v for k, v in flt.items()):
                d.update(update.get("$set", {})); return type("R", (), {"upserted_id": None, "matched_count": 1})()
        if upsert:
            doc = dict(flt); doc.update(update.get("$set", {})); doc.update(update.get("$setOnInsert", {}))
            self.docs.append(doc); return type("R", (), {"upserted_id": len(self.docs), "matched_count": 0})()
        return type("R", (), {"upserted_id": None, "matched_count": 0})()
    async def count_documents(self, q, **k):
        return sum(1 for d in self.docs if all(d.get(k2) == v for k2, v in q.items()))


class FakeDB:
    def __init__(self): self._c = {}
    def __getitem__(self, n): return self._c.setdefault(n, FakeColl())


@pytest.fixture
def fakedb(monkeypatch):
    db = FakeDB(); monkeypatch.setattr(A, "_db", lambda: db); return db


@pytest.mark.asyncio
async def test_submit_feedback_dedup(fakedb):
    a = await A.submit_feedback("d1", "r1", "date", "tag", vibe_tag="cozy", was_recommended=True)
    b = await A.submit_feedback("d1", "r1", "date", "tag", vibe_tag="cozy", was_recommended=True)
    assert a is True and b is True
    assert len(fakedb[A.FEEDBACK].docs) == 1
    assert fakedb[A.FEEDBACK].docs[0]["weight"] == 1.0


@pytest.mark.asyncio
async def test_feedback_count_for_restaurant(fakedb):
    await A.submit_feedback("d1", "r1", "date", "tag", was_recommended=False)
    assert await A.feedback_count_for_restaurant("r1") == 1
