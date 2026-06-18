# tests/test_engine_place.py
import asyncio
from src.services.finder.engine import place as P

class FakeColl:
    def __init__(self, docs): self._docs = docs
    def find(self, flt, proj=None):
        async def gen():
            for d in self._docs: yield d
        return gen()
class FakeDB:
    def __init__(self, docs): self.finderrestaurants = FakeColl(docs)

DOCS = [{"name":"Chadha's","slug":"chadhas"},{"name":"Therapy Bar","slug":"therapy"}]

def test_resolves_typo_to_venue(monkeypatch):
    db = FakeDB(DOCS)
    out = asyncio.run(P.resolve_venue(db, "chadhass"))
    assert out and out["slug"] == "chadhas"

def test_apostrophe_insensitive(monkeypatch):
    out = asyncio.run(P.resolve_venue(FakeDB(DOCS), "chadhas"))
    assert out["slug"] == "chadhas"

def test_no_confident_match_returns_none():
    out = asyncio.run(P.resolve_venue(FakeDB(DOCS), "zzz nonexistent"))
    assert out is None
