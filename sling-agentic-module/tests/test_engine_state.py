# tests/test_engine_state.py
import asyncio
from src.services.finder.engine import state as S

class FakeColl:
    def __init__(self): self.doc = None
    async def find_one(self, flt): return self.doc
    async def update_one(self, flt, update, upsert=False):
        if self.doc is None: self.doc = {"sessionId": flt["sessionId"], "shown": []}
        self.doc.update(update.get("$set", {}))
        for k, v in update.get("$push", {}).items():
            self.doc.setdefault(k, [])
            each = v.get("$each", []); self.doc[k] = (self.doc[k] + each)[-v.get("$slice", 60):] if v.get("$slice",0)>=0 else self.doc[k]+each
class FakeDB:
    def __init__(self): self.finderenginestate = FakeColl()

def test_save_then_load_roundtrip(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(S, "_db", lambda: db)
    asyncio.run(S.save_state(db, "s1", "dev", intent={"categories":["cafe"]}, anchor={"lat":19.3}, add_shown=["a","b"]))
    st = asyncio.run(S.load_state(db, "s1"))
    assert st["intent"]["categories"] == ["cafe"] and st["shown"] == ["a","b"]
    asyncio.run(S.save_state(db, "s1", "dev", intent={"categories":["cafe"]}, anchor={"lat":19.3}, add_shown=["c"]))
    st2 = asyncio.run(S.load_state(db, "s1"))
    assert st2["shown"] == ["a","b","c"]

def test_load_missing_returns_empty(monkeypatch):
    db = FakeDB(); monkeypatch.setattr(S, "_db", lambda: db)
    assert asyncio.run(S.load_state(db, "nope")) == {}
