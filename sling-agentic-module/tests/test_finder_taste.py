# sling-agentic-module/tests/test_finder_taste.py
import asyncio
import pytest
from src.services.finder import taste
from src.models.finder import StructuredQuery


class FakeColl:
    def __init__(self):
        self.doc = None
    async def update_one(self, flt, update, upsert=False):
        if self.doc is None:
            self.doc = {"deviceId": flt["deviceId"]}
            self.doc.update(update.get("$setOnInsert", {}))
        for k, v in update.get("$set", {}).items():
            self.doc[k] = v
        for k, v in update.get("$inc", {}).items():
            if "." in k:                          # nest dotted keys like real Mongo
                parent, child = k.split(".", 1)
                self.doc.setdefault(parent, {})
                self.doc[parent][child] = self.doc[parent].get(child, 0) + v
            else:
                self.doc[k] = self.doc.get(k, 0) + v
        for k, v in update.get("$pull", {}).items():
            self.doc[k] = [x for x in self.doc.get(k, []) if x != v]
        for k, spec in update.get("$push", {}).items():
            cur = [spec["$each"][0]] + self.doc.get(k, [])   # prepend (most-recent-first)
            slc = spec.get("$slice")
            self.doc[k] = cur[:slc] if isinstance(slc, int) and slc >= 0 else cur
    async def find_one(self, flt):
        return self.doc


class FakeDB:
    def __init__(self):
        self.findertaste = FakeColl()


def _patch(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(taste, "_db", lambda: db)
    return db


def test_observe_accumulates_then_loads(monkeypatch):
    _patch(monkeypatch)
    q = StructuredQuery(raw="bbq in bandra", cuisine_tokens=["bbq"],
                        area="Bandra West", price_intent="cheap")
    asyncio.run(taste.observe("dev-1", q))
    asyncio.run(taste.observe("dev-1", q))
    prof = asyncio.run(taste.load("dev-1"))
    assert prof is not None
    assert prof.cuisines.get("bbq") == 2
    assert prof.areas.get("bandra west") == 2
    assert prof.budget_lean.get("value") == 2
    assert prof.turn_count == 2


def test_observe_no_budget_lean_when_price_unstated(monkeypatch):
    """A query with no price_intent and no budget_max records no budget lean."""
    _patch(monkeypatch)
    q = StructuredQuery(raw="i'm hungry")
    asyncio.run(taste.observe("dev-unstated", q))
    prof = asyncio.run(taste.load("dev-unstated"))
    assert prof.budget_lean.get("mid") is None
    assert prof.budget_lean == {}


def test_observe_never_raises_on_bad_db(monkeypatch):
    class Boom:
        def __getattr__(self, _):
            raise RuntimeError("mongo down")
    monkeypatch.setattr(taste, "_db", lambda: Boom())
    # must swallow and return None — memory is never load-bearing
    asyncio.run(taste.observe("dev-1", StructuredQuery(raw="x")))


def test_load_missing_device_returns_none(monkeypatch):
    _patch(monkeypatch)
    assert asyncio.run(taste.load("nobody")) is None


def test_load_never_raises_on_bad_db(monkeypatch):
    """load() must swallow exceptions during construction, not just find_one."""
    class Boom:
        def __getattr__(self, _):
            raise RuntimeError("mongo down")
    monkeypatch.setattr(taste, "_db", lambda: Boom())
    # must swallow and return None — memory is never load-bearing
    result = asyncio.run(taste.load("dev"))
    assert result is None


def test_load_never_raises_on_malformed_doc(monkeypatch):
    """load() must swallow exceptions during TasteProfile construction."""
    db = FakeDB()
    # Store a doc with cuisines as a non-dict (malformed)
    db.findertaste.doc = {
        "deviceId": "dev",
        "cuisines": 123,  # Not a dict — _trim will raise TypeError
    }
    monkeypatch.setattr(taste, "_db", lambda: db)
    # must swallow and return None — memory is never load-bearing
    result = asyncio.run(taste.load("dev"))
    assert result is None


def test_record_feedback_moves_slug_between_lists(monkeypatch):
    db = _patch(monkeypatch)
    asyncio.run(taste.record_feedback("dev-2", "the-table", "loved"))
    prof = asyncio.run(taste.load("dev-2"))
    assert "the-table" in prof.loved
    asyncio.run(taste.record_feedback("dev-2", "the-table", "rejected"))
    prof = asyncio.run(taste.load("dev-2"))
    assert "the-table" in prof.rejected and "the-table" not in prof.loved


def test_record_feedback_bad_signal_noop(monkeypatch):
    _patch(monkeypatch)
    asyncio.run(taste.record_feedback("dev-2", "x", "bogus"))  # must not raise
