"""report_cache: fresh hit, stale recompute, refresh bypass, error-not-cached,
and graceful no-Mongo degradation."""
from datetime import datetime, timedelta, timezone

import pytest

import src.services.report_cache as rc


class FakeColl:
    def __init__(self):
        self.docs = {}

    async def find_one(self, q):
        return self.docs.get((q["restaurantId"], q["kind"]))

    async def update_one(self, q, update, upsert=False):
        key = (q["restaurantId"], q["kind"])
        doc = {"restaurantId": q["restaurantId"], "kind": q["kind"], **update["$set"]}
        self.docs[key] = doc

    async def create_index(self, *a, **k):
        return None


@pytest.fixture
def coll(monkeypatch):
    fake = FakeColl()
    monkeypatch.setattr(rc, "_coll", lambda: fake)
    return fake


async def _compute_counter(payload, calls):
    calls.append(1)
    return payload


@pytest.mark.asyncio
async def test_first_call_computes_and_stores(coll):
    calls = []
    out = await rc.cached_report("r1", "pricing", 600, lambda: _compute_counter({"a": 1}, calls))
    assert out == {"a": 1} and len(calls) == 1
    assert ("r1", "pricing") in coll.docs


@pytest.mark.asyncio
async def test_second_call_is_cached(coll):
    calls = []
    await rc.cached_report("r1", "pricing", 600, lambda: _compute_counter({"a": 1}, calls))
    out = await rc.cached_report("r1", "pricing", 600, lambda: _compute_counter({"a": 2}, calls))
    assert out["a"] == 1 and out["_cached"] is True and len(calls) == 1


@pytest.mark.asyncio
async def test_stale_recomputes(coll):
    calls = []
    await rc.cached_report("r1", "pricing", 600, lambda: _compute_counter({"a": 1}, calls))
    coll.docs[("r1", "pricing")]["computedAt"] = datetime.now(timezone.utc) - timedelta(seconds=601)
    out = await rc.cached_report("r1", "pricing", 600, lambda: _compute_counter({"a": 2}, calls))
    assert out == {"a": 2} and len(calls) == 2


@pytest.mark.asyncio
async def test_refresh_bypasses_cache(coll):
    calls = []
    await rc.cached_report("r1", "pricing", 600, lambda: _compute_counter({"a": 1}, calls))
    out = await rc.cached_report("r1", "pricing", 600,
                                 lambda: _compute_counter({"a": 2}, calls), refresh=True)
    assert out == {"a": 2} and len(calls) == 2


@pytest.mark.asyncio
async def test_error_payload_not_cached(coll):
    calls = []
    await rc.cached_report("r1", "alerts", 600, lambda: _compute_counter({"error": "boom"}, calls))
    out = await rc.cached_report("r1", "alerts", 600, lambda: _compute_counter({"ok": 1}, calls))
    assert out == {"ok": 1} and len(calls) == 2     # the error was never stored


@pytest.mark.asyncio
async def test_no_mongo_degrades_to_compute(monkeypatch):
    monkeypatch.setattr(rc, "_coll", lambda: None)
    calls = []
    out = await rc.cached_report("r1", "pricing", 600, lambda: _compute_counter({"a": 1}, calls))
    assert out == {"a": 1} and len(calls) == 1
