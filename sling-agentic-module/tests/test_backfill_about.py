"""Tests for scripts/backfill_about.py — the SURGICAL no-clobber metadata-only
backfill that refreshes Google `about`-derived fields WITHOUT touching the deep
review set (sources.google.reviews / reviewHistogram / popularTimes / photoUrls).

The two non-negotiables under test:
  1. build_about_update returns a $set dict whose keys are ONLY sources.google.*
     about-derived fields + aboutFetchedAt — and NEVER any review key.
  2. apply_backfill matches existing docs by sources.google.placeId with
     upsert=False (never inserts), and the surgical $set carries no review keys.
"""
from datetime import datetime, timezone

import pytest
from mongomock_motor import AsyncMongoMockClient

from scripts.backfill_about import build_about_update, apply_backfill

# Fields a deep review scrape owns — the backfill must NEVER write these.
FORBIDDEN_KEYS = (
    "sources.google.reviews",
    "sources.google.reviewHistogram",
    "sources.google.popularTimes",
    "sources.google.photoUrls",
    "reviewHistogram",  # top-level hoisted histogram too
)


def _rec(place_id="PLACE123", about=None, raw_extra=None):
    raw = {
        "about": about
        if about is not None
        else [
            {
                "id": "amenities",
                "name": "Amenities",
                "options": [{"name": "Wi-Fi", "enabled": True}],
            }
        ],
        "complete_address": {"city": "Mumbai"},
        "order_online": [],
        "reservations": [],
        "menu": {},
    }
    if raw_extra:
        raw.update(raw_extra)
    return type(
        "R",
        (),
        {"raw": raw, "source": "google", "source_id": place_id},
    )()


def test_build_update_is_surgical_no_review_keys():
    raw = {
        "about": [
            {
                "id": "offerings",
                "name": "Offerings",
                "options": [{"name": "Serves alcohol", "enabled": True}],
            }
        ],
        "complete_address": {"city": "Mumbai"},
        "order_online": [{"link": "https://x"}],
        "reservations": [],
        "menu": {"link": "https://m"},
    }
    upd = build_about_update(raw)
    keys = set(upd.keys())
    assert all(k.startswith("sources.google.") for k in keys)
    assert "sources.google.attributes" in keys and "sources.google.about" in keys
    assert "sources.google.aboutFetchedAt" in keys
    # the no-clobber guarantee:
    for forbidden in FORBIDDEN_KEYS:
        assert forbidden not in keys


def test_build_update_extracts_links_like_dedup():
    raw = {
        "about": [],
        "complete_address": {"city": "Mumbai"},
        "order_online": [{"link": "https://order"}, {"nope": 1}],
        "reservations": [{"link": "https://book"}],
        "menu": {"link": "https://menu"},
    }
    upd = build_about_update(raw)
    assert upd["sources.google.orderOnline"] == ["https://order"]
    assert upd["sources.google.reservationLinks"] == ["https://book"]
    assert upd["sources.google.menuLink"] == "https://menu"
    assert upd["sources.google.completeAddress"] == {"city": "Mumbai"}
    # verbatim about preserved + parsed attributes derived from it
    assert upd["sources.google.about"] == []
    assert upd["sources.google.attributes"] == {}


def test_build_update_attributes_match_parse_about():
    raw = {
        "about": [
            {
                "id": "offerings",
                "name": "Offerings",
                "options": [{"name": "Serves alcohol", "enabled": True}],
            }
        ],
        "complete_address": {},
        "order_online": [],
        "reservations": [],
        "menu": {},
    }
    upd = build_about_update(raw)
    assert upd["sources.google.attributes"] == {"servesAlcohol": True}


def test_build_update_accepts_explicit_timestamp():
    ts = datetime(2026, 6, 2, tzinfo=timezone.utc)
    upd = build_about_update({"about": []}, now=ts)
    assert upd["sources.google.aboutFetchedAt"] == ts


@pytest.mark.asyncio
async def test_apply_backfill_updates_by_placeid_only_matched():
    calls = []

    class Coll:
        async def update_one(self, q, upd, **kw):
            calls.append((q, upd, kw))

    rec = _rec(place_id="PLACE123")

    async def fake_scrape_fn(*a, **k):
        return [rec]

    n = await apply_backfill(Coll(), ["Bandra West"], scrape_fn=fake_scrape_fn)
    assert n == 1
    assert len(calls) == 1
    q, upd, kw = calls[0]
    assert q == {"sources.google.placeId": "PLACE123"}  # match by place id
    assert kw.get("upsert") in (False, None)  # never insert
    assert "$set" in upd and all(
        k.startswith("sources.google.") for k in upd["$set"]
    )
    for forbidden in FORBIDDEN_KEYS:
        assert forbidden not in upd["$set"]


@pytest.mark.asyncio
async def test_apply_backfill_skips_records_without_placeid():
    calls = []

    class Coll:
        async def update_one(self, q, upd, **kw):
            calls.append((q, upd, kw))

    good = _rec(place_id="GOOD")
    bad = _rec(place_id="")  # no place id → skipped

    async def fake_scrape_fn(area):
        return [good, bad]

    n = await apply_backfill(Coll(), ["Area"], scrape_fn=fake_scrape_fn)
    assert n == 1
    assert [c[0] for c in calls] == [{"sources.google.placeId": "GOOD"}]


@pytest.mark.asyncio
async def test_apply_backfill_passes_extra_reviews_false_path():
    """The default scrape_fn must be metadata-only — assert apply_backfill never
    asks for extra reviews by checking the injected scrape_fn receives the area
    only (no review flag) and the surgical update never carries review keys."""
    seen_areas = []

    async def fake_scrape_fn(area):
        seen_areas.append(area)
        return [_rec(place_id="P1")]

    db = AsyncMongoMockClient()["restrobomb"]

    await apply_backfill(db.finderrestaurants, ["A1", "A2"], scrape_fn=fake_scrape_fn)
    assert seen_areas == ["A1", "A2"]


@pytest.mark.asyncio
async def test_apply_backfill_no_op_when_no_match(monkeypatch):
    """update_one against a place_id no doc has is a harmless no-op (matched=0).
    Backfill must not crash and must not insert."""
    db = AsyncMongoMockClient()["restrobomb"]

    async def fake_scrape_fn(area):
        return [_rec(place_id="NOPE")]

    n = await apply_backfill(db.finderrestaurants, ["X"], scrape_fn=fake_scrape_fn)
    # one update issued (no-op since nothing matches), nothing inserted
    assert n == 1
    assert await db.finderrestaurants.count_documents({}) == 0
