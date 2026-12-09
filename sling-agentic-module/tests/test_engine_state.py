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
            each = v.get("$each", [])
            cur = self.doc[k] + list(each)
            s = v.get("$slice")
            if isinstance(s, int) and s < 0:
                self.doc[k] = cur[s:]  # negative: keep last |s|
            elif isinstance(s, int) and s >= 0:
                self.doc[k] = cur[:s]  # positive: keep first s
            else:
                self.doc[k] = cur  # no slice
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

def test_shown_cap_at_60(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(S, "_db", lambda: db)
    # Save 70 distinct slugs
    shown_70 = [f"s{i}" for i in range(70)]
    asyncio.run(S.save_state(db, "s1", "dev", intent={}, anchor={}, add_shown=shown_70))
    # Load and verify capped to 60, keeping the last 60 (most recent)
    st = asyncio.run(S.load_state(db, "s1"))
    assert len(st["shown"]) == 60, f"Expected 60 items, got {len(st['shown'])}"
    assert st["shown"][0] == "s10", f"Expected first to be s10, got {st['shown'][0]}"
    assert st["shown"][-1] == "s69", f"Expected last to be s69, got {st['shown'][-1]}"
