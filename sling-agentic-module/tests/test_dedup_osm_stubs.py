"""Tests for scripts/dedup_osm_stubs.py — the SURGICAL, REVERSIBLE, DRY-RUN-FIRST
suppressor of OSM-only stubs that duplicate a co-located Google-sourced doc (the
SAME physical place scraped twice).

The non-negotiables under test:
  1. A dup requires BOTH normalized-name match AND geo proximity (~150m). Name
     alone is NOT enough (two "Starbucks" in different areas are NOT dups).
  2. Suppression is SOFT + reversible: the OSM stub gets status="inactive" +
     supersededBy + supersededAt. The Google doc is NEVER touched.
  3. dry_run=True (the default) writes NOTHING.
"""
import pytest

from scripts.dedup_osm_stubs import (
    _norm_name,
    _haversine_m,
    find_duplicate_google,
    suppress_osm_duplicates,
)


# ── Pure helpers ────────────────────────────────────────────────────────────
def test_norm_name():
    # case / punctuation / whitespace / diacritics insensitive
    assert _norm_name("  Café Andora!! ") == _norm_name("cafe andora")
    assert _norm_name("THE  Bombay--Canteen") == _norm_name("the bombay canteen")


def test_haversine_close_and_far():
    assert _haversine_m(19.06, 72.83, 19.0601, 72.8301) < 150     # ~same spot
    assert _haversine_m(19.06, 72.83, 19.10, 72.90) > 150         # far


# ── find_duplicate_google: a synchronous fake collection ────────────────────
def _geo(lng, lat):
    return {"type": "Point", "coordinates": [lng, lat]}


class FakeFindColl:
    """Minimal sync coll whose .find(query) returns a list-like cursor of the
    google candidates we hand it. We assert the geo gate is applied in Python."""

    def __init__(self, google_docs):
        self._google = google_docs

    def find(self, query, *a, **k):
        # caller filters to google docs; we just return our seeded google docs
        return list(self._google)


def test_find_duplicate_google_matches_name_and_geo():
    osm = {
        "_id": "osm1",
        "name": "Café Andora",
        "geo": _geo(72.83, 19.06),
        "sources": {"osm": {}},
    }
    g = {
        "_id": "g1",
        "finderSlug": "cafe-andora-mumbai-abc123",
        "name": "Cafe Andora",
        "geo": _geo(72.8301, 19.0601),  # ~same spot
        "sources": {"google": {}},
    }
    coll = FakeFindColl([g])
    match = find_duplicate_google(coll, osm)
    assert match is not None and match["_id"] == "g1"


def test_find_duplicate_google_rejects_far_same_name():
    # Same normalized name but far away (a chain) → NOT a dup.
    osm = {
        "_id": "osm1",
        "name": "Starbucks",
        "geo": _geo(72.83, 19.06),
        "sources": {"osm": {}},
    }
    g = {
        "_id": "g1",
        "name": "Starbucks",
        "geo": _geo(72.90, 19.10),  # far
        "sources": {"google": {}},
    }
    coll = FakeFindColl([g])
    assert find_duplicate_google(coll, osm) is None


def test_find_duplicate_google_no_geo_returns_none():
    osm = {"_id": "osm1", "name": "Café Andora", "sources": {"osm": {}}}  # no geo
    g = {"_id": "g1", "name": "Cafe Andora", "geo": _geo(72.83, 19.06)}
    coll = FakeFindColl([g])
    assert find_duplicate_google(coll, osm) is None


def test_find_duplicate_google_name_mismatch_returns_none():
    osm = {"_id": "osm1", "name": "Cafe Andora", "geo": _geo(72.83, 19.06)}
    g = {"_id": "g1", "name": "Totally Different Place", "geo": _geo(72.8301, 19.0601)}
    coll = FakeFindColl([g])
    assert find_duplicate_google(coll, osm) is None


# ── Orchestration: async fake collection (mirrors test_backfill_about) ───────
class AsyncFakeColl:
    """Async fake Mongo collection. .find(query) returns a cursor with
    .to_list(); .update_one records every call. Seeded with osm + google docs;
    find() crudely honours the two filters the script uses (sources.osm exists
    / sources.google exists) so the iteration and candidate queries both work."""

    def __init__(self, docs):
        self._docs = list(docs)
        self.update_calls = []  # (query, update, kwargs)

    def _matches(self, doc, query):
        for k, cond in query.items():
            if k == "sources.osm":
                has = "osm" in (doc.get("sources") or {})
                if cond.get("$exists") is True and not has:
                    return False
                if cond.get("$exists") is False and has:
                    return False
            elif k == "sources.google":
                has = "google" in (doc.get("sources") or {})
                if cond.get("$exists") is True and not has:
                    return False
                if cond.get("$exists") is False and has:
                    return False
            elif k == "status":
                # supports {"$ne": "inactive"}
                if isinstance(cond, dict) and "$ne" in cond:
                    if doc.get("status") == cond["$ne"]:
                        return False
                elif doc.get("status") != cond:
                    return False
            elif k == "name":
                # coarse regex-ish: script may pass a regex or exact; we just
                # return all google docs and let _norm_name compare in Python.
                pass
        return True

    class _Cursor:
        def __init__(self, items):
            self._items = items

        def limit(self, n):
            self._items = self._items[:n] if n else self._items
            return self

        async def to_list(self, length=None):
            return list(self._items)

    def find(self, query, *a, **k):
        items = [d for d in self._docs if self._matches(d, query)]
        return self._Cursor(items)

    async def update_one(self, query, update, **kwargs):
        self.update_calls.append((query, update, kwargs))
        # apply to in-memory doc so a re-scan wouldn't re-suppress
        for d in self._docs:
            if d.get("_id") == query.get("_id"):
                d.update(update.get("$set", {}))
        return type("R", (), {"matched_count": 1, "modified_count": 1})()


def _osm(_id, name, lng, lat):
    return {
        "_id": _id,
        "name": name,
        "geo": _geo(lng, lat),
        "status": "active",
        "sources": {"osm": {}},
    }


def _google(_id, slug, name, lng, lat):
    return {
        "_id": _id,
        "finderSlug": slug,
        "name": name,
        "geo": _geo(lng, lat),
        "status": "active",
        "sources": {"google": {}},
    }


@pytest.mark.asyncio
async def test_suppress_apply_suppresses_colocated_dup_only():
    osm_dup = _osm("osm-dup", "Café Andora", 72.83, 19.06)
    osm_far = _osm("osm-far", "Starbucks", 72.83, 19.06)  # same name far google
    g_match = _google("g-1", "cafe-andora-xyz", "Cafe Andora", 72.8301, 19.0601)
    g_far = _google("g-2", "starbucks-far", "Starbucks", 72.90, 19.10)
    coll = AsyncFakeColl([osm_dup, osm_far, g_match, g_far])

    res = await suppress_osm_duplicates(coll, dry_run=False)

    # Exactly ONE update_one, against the co-located OSM dup.
    assert len(coll.update_calls) == 1
    q, upd, kw = coll.update_calls[0]
    assert q == {"_id": "osm-dup"}
    sset = upd["$set"]
    assert sset["status"] == "inactive"
    assert sset["supersededBy"] == "cafe-andora-xyz"  # google finderSlug
    assert "supersededAt" in sset
    # NEVER touch the google doc.
    touched_ids = {c[0]["_id"] for c in coll.update_calls}
    assert "g-1" not in touched_ids and "g-2" not in touched_ids
    # the far same-name OSM stub is left alone.
    assert "osm-far" not in touched_ids

    assert res["duplicates"] == 1
    assert res["suppressed"] == 1


@pytest.mark.asyncio
async def test_suppress_dry_run_writes_nothing():
    osm_dup = _osm("osm-dup", "Café Andora", 72.83, 19.06)
    g_match = _google("g-1", "cafe-andora-xyz", "Cafe Andora", 72.8301, 19.0601)
    coll = AsyncFakeColl([osm_dup, g_match])

    res = await suppress_osm_duplicates(coll, dry_run=True)

    assert coll.update_calls == []          # NOTHING written
    assert res["duplicates"] == 1            # but the dup is still detected/reported
    assert res["suppressed"] == 0


@pytest.mark.asyncio
async def test_suppress_falls_back_to_id_when_no_slug():
    osm_dup = _osm("osm-dup", "Café Andora", 72.83, 19.06)
    g_match = _google("g-1", None, "Cafe Andora", 72.8301, 19.0601)
    g_match["finderSlug"] = None
    coll = AsyncFakeColl([osm_dup, g_match])

    await suppress_osm_duplicates(coll, dry_run=False)
    q, upd, kw = coll.update_calls[0]
    assert upd["$set"]["supersededBy"] == "g-1"  # str(_id) fallback
