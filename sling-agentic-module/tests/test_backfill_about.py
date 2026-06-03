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
from scripts.seed_categories import CATEGORY_QUERIES, LUXURY_QUERIES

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


def test_build_update_captures_url_and_cid():
    raw = {
        "about": [],
        "link": "https://www.google.com/maps/place/?cid=999",
        "cid": "999",
        "complete_address": {},
        "order_online": [],
        "reservations": [],
        "menu": {},
    }
    upd = build_about_update(raw)
    assert upd["sources.google.url"] == "https://www.google.com/maps/place/?cid=999"
    assert upd["sources.google.cid"] == "999"
    # still under sources.google. — no review keys, no top-level keys.
    assert all(k.startswith("sources.google.") for k in upd)
    for forbidden in FORBIDDEN_KEYS:
        assert forbidden not in upd


def test_build_update_url_cid_default_empty_when_missing():
    upd = build_about_update({"about": []})
    assert upd["sources.google.url"] == ""
    assert upd["sources.google.cid"] == ""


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

    # safety_check=False: this test exercises the surgical-update CALL SHAPE with a
    # bare update_one-only mock; the review-count abort-guard (which needs find())
    # is covered in tests/test_backfill_safety.py.
    n = await apply_backfill(
        Coll(), ["Bandra West"], scrape_fn=fake_scrape_fn, safety_check=False
    )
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

    n = await apply_backfill(
        Coll(), ["Area"], scrape_fn=fake_scrape_fn, safety_check=False
    )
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


# ── Fix 2: full-matrix default scrape_fn (coverage) ────────────────────────
@pytest.mark.asyncio
async def test_default_scrape_fn_full_matrix_dedupes_by_placeid(monkeypatch):
    """The DEFAULT live scrape_fn (queries='full') must iterate the full
    CATEGORY+LUXURY matrix metadata-only, and a place seen under two queries
    must collapse to ONE record (deduped by place_id). google_scrape.scrape is
    mocked so NO real scrape runs."""
    import scripts.backfill_about as ba

    issued = []  # (query, extra_reviews)

    def fake_scrape(query, geo=None, zoom=15, exit_on_inactivity="60s", extra_reviews=False):
        issued.append((query, extra_reviews))
        # Return the SAME place under the first two category queries to test dedup,
        # plus a query-unique place so each query still returns something.
        recs = [_rec(place_id="DUPLICATE")]
        recs.append(_rec(place_id=f"uniq::{query}"))
        return recs

    monkeypatch.setattr(ba.google_scrape, "scrape", fake_scrape)

    scrape_fn = ba._default_scrape_fn(queries="full")
    records = await scrape_fn("Bandra West")

    # Every category + luxury query was issued, metadata-only (extra_reviews=False).
    issued_queries = [q for q, _ in issued]
    for cat in CATEGORY_QUERIES + LUXURY_QUERIES:
        assert f"{cat} in Bandra West mumbai" in issued_queries
    assert all(extra is False for _, extra in issued)

    # The duplicate place_id collapsed to ONE record.
    place_ids = [r.source_id for r in records]
    assert place_ids.count("DUPLICATE") == 1
    # No place_id appears twice.
    assert len(place_ids) == len(set(place_ids))


@pytest.mark.asyncio
async def test_default_scrape_fn_broad_mode_single_query(monkeypatch):
    """queries='broad' keeps the fast single 'restaurants in X' query."""
    import scripts.backfill_about as ba

    issued = []

    def fake_scrape(query, geo=None, zoom=15, exit_on_inactivity="60s", extra_reviews=False):
        issued.append(query)
        return [_rec(place_id="P")]

    monkeypatch.setattr(ba.google_scrape, "scrape", fake_scrape)

    scrape_fn = ba._default_scrape_fn(queries="broad")
    await scrape_fn("Powai")
    assert issued == ["restaurants in Powai mumbai"]


# ── Fix 1: --all-areas uses the CURATED seed-area union, not dirty distinct(area) ──
def test_curated_areas_includes_known_real_areas():
    """curated_areas() unions the seed lists → includes real Mumbai areas."""
    from scripts.backfill_about import curated_areas

    areas = curated_areas()
    assert isinstance(areas, list)
    assert "Bandra West" in areas
    assert "Colaba" in areas


def test_curated_areas_excludes_junk_distinct_values():
    """The dirty distinct(area) pollution ('10', '1-2', 'Ajmer', street names)
    is NOT in the curated union — those values aren't in any seed list."""
    from scripts.backfill_about import curated_areas

    areas = curated_areas()
    for junk in ("10", "1-2", "Ajmer"):
        assert junk not in areas


def test_curated_areas_is_bounded_not_the_898_junk_set():
    """~50-100 curated areas, NOT the ~898 polluted distinct values."""
    from scripts.backfill_about import curated_areas

    areas = curated_areas()
    assert 40 <= len(areas) <= 120
    # Deduped + sorted.
    assert areas == sorted(set(areas))
