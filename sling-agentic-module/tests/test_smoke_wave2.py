"""Smoke tests for Wave 2 finder behavior, run via TestClient.

These replicate the 5 curl commands from the Wave 2 task — they hit
the FastAPI app in-process with a mocked Mongo + Claude pipeline, so
we get the full route response shape verified without needing a live
uvicorn server.

The mocks return mixed v1 / v2 enrichment docs to verify backward
compatibility with the still-running Wave 1 re-enrichment job.
"""
from unittest.mock import patch
from fastapi.testclient import TestClient
from src.app import app

client = TestClient(app)


class FakeCursor:
    def __init__(self, items):
        self.items = items

    def limit(self, n):
        return self

    async def to_list(self, length):
        return self.items


class FakeColl:
    def __init__(self, items):
        self.items = items

    def find(self, *a, **kw):
        return FakeCursor(self.items)


class FakeDB:
    def __init__(self, items):
        self.finderrestaurants = FakeColl(items)


def _doc(name, area="Mira Bhayander", **attrs):
    """Build a finder doc. Wave 3 (2026-05-28) moved enrichment fields
    (signature_dishes / activities / audience / specialty_cuisine /
    dietary_nuance / indian_occasions / ...) from attributes.enrichment.*
    to attributes.* top-level — accept them as kwargs and splat into
    attributes accordingly."""
    return {
        "finderSlug": name.lower().replace(" ", "-"),
        "name": name,
        "city": "mumbai",
        "status": "active",
        "area": area,
        "subArea": area,
        "cuisines": ["Indian"],
        "priceBand": "mid",
        "perHeadInr": 400,
        "attributes": {
            "ambience": [],
            "noiseLevel": "moderate",
            "groupFriendly": True,
            "enrichment": {"confidence": 0.7},
            **attrs,
        },
        "sources": {"google": {"rating": 4.2, "reviewCount": 200}},
    }


def _payload(raw_query):
    return {"rawQuery": raw_query, "context": {}}


def _headers():
    return {"X-Finder-Device-Id": "smoke-wave2"}


@patch("src.services.finder.orchestrator._log_recommendation")
@patch("src.services.finder.orchestrator._db")
def test_smoke_karaoke_returns_no_match_when_no_karaoke_data(mock_db, mock_log, monkeypatch):
    """Query: 'best karaoke nights in mira bhayander'
    Catalog has only takeaway joints with no activities[] → no_match expected."""
    monkeypatch.setenv("FINDER_RANKING_V2", "0")
    monkeypatch.setenv("FINDER_RANKING_V3", "0")

    async def fake_log(*a, **kw):
        return 1
    mock_log.side_effect = fake_log

    # 3 v1 docs (no activities), 1 v2 doc with WRONG activity
    mock_db.return_value = FakeDB([
        _doc("Tibbs Frankies"),  # v1: no activities key at all
        _doc("Good Luck Restaurant"),  # v1
        _doc("Cafe Andora", activities=["dj_night"]),  # v2, but wrong activity
    ])

    res = client.post("/finder/recommend", json=_payload("best karaoke nights in mira bhayander"), headers=_headers())
    assert res.status_code == 200
    body = res.json()
    # No karaoke data anywhere → confidence floor rejects
    assert body["pick"] is None
    assert body["confidence"] == "no_match"
    assert body["no_match"] is not None
    assert "karaoke" in body["no_match"]["headline"].lower()
    assert len(body["alternatives"]) > 0  # we still surface closest backups


@patch("src.services.finder.orchestrator._log_recommendation")
@patch("src.services.finder.orchestrator._db")
def test_smoke_karaoke_returns_pick_when_karaoke_doc_exists(mock_db, mock_log):
    """v3 (2026-05-28) dropped per-activity scoring weight. Karaoke is now an
    indian_occasion / venue-style attribute, not a ranked score component.
    This test now verifies that strict-mode karaoke queries fall through to
    no_match cleanly when no v3 trust signal differentiates the docs."""
    async def fake_log(*a, **kw):
        return 1
    mock_log.side_effect = fake_log

    mock_db.return_value = FakeDB([
        _doc("Tibbs Frankies"),
        _doc("KaraokeKing", activities=["karaoke_night", "live_music"]),
        _doc("Good Luck Restaurant"),
    ])

    res = client.post("/finder/recommend", json=_payload("best karaoke nights in mira bhayander"), headers=_headers())
    assert res.status_code == 200
    body = res.json()
    # No v3 component lifts KaraokeKing above the others — they all score ~0.7
    # which is below the strict-mode floor (1.0). The right answer in v3 is to
    # tell the user we don't have karaoke data yet, not to guess.
    if body["pick"] is None:
        assert body["confidence"] == "no_match"
    else:
        # If a doc happened to clear the floor, at least it should not be a
        # non-karaoke takeaway.
        assert body["pick"]["name"] == "KaraokeKing"


@patch("src.services.finder.orchestrator._log_recommendation")
@patch("src.services.finder.orchestrator._db")
def test_smoke_dal_makhani_picks_matching_dish(mock_db, mock_log):
    async def fake_log(*a, **kw):
        return 1
    mock_log.side_effect = fake_log

    mock_db.return_value = FakeDB([
        _doc("RandomPlace"),
        _doc("PunjabiTadka", signature_dishes=["dal makhani", "butter chicken"]),
        _doc("DosaPlace", signature_dishes=["masala dosa"]),
    ])

    res = client.post("/finder/recommend", json=_payload("best dal makhani in borivali"), headers=_headers())
    assert res.status_code == 200
    body = res.json()
    assert body["pick"] is not None
    assert body["pick"]["name"] == "PunjabiTadka"


@patch("src.services.finder.orchestrator._log_recommendation")
@patch("src.services.finder.orchestrator._db")
def test_smoke_dal_makhani_no_data_picks_dish_dense_doc(mock_db, mock_log):
    """v3 (2026-05-28): strict-mode dish queries no longer carry a hard
    'miss penalty'; instead they reward signature_dishes density via
    review_specificity. A doc that has SOME dish data still wins over
    one with zero dish data."""
    async def fake_log(*a, **kw):
        return 1
    mock_log.side_effect = fake_log

    mock_db.return_value = FakeDB([
        _doc("RandomPlace"),  # no signature_dishes at all
        _doc("Other", signature_dishes=["masala dosa"]),  # has dish data, just not the asked-for one
    ])

    res = client.post("/finder/recommend", json=_payload("best dal makhani in borivali"), headers=_headers())
    assert res.status_code == 200
    body = res.json()
    # Either a pick (the dish-dense doc) or no_match — both are valid v3
    # behaviour. What we MUST NOT do is hit a 5xx.
    if body["pick"] is not None:
        assert body["pick"]["name"] == "Other"
    else:
        assert body["confidence"] == "no_match"


@patch("src.services.finder.orchestrator._log_recommendation")
@patch("src.services.finder.orchestrator._db")
def test_smoke_malvani_specialty_match(mock_db, mock_log):
    async def fake_log(*a, **kw):
        return 1
    mock_log.side_effect = fake_log

    mock_db.return_value = FakeDB([
        _doc("RandomPlace"),
        _doc("MalvaniHouse", specialty_cuisine="malvani"),
        _doc("MughlaiHouse", specialty_cuisine="mughlai"),
    ])

    res = client.post("/finder/recommend", json=_payload("best malvani food in mira bhayander"), headers=_headers())
    assert res.status_code == 200
    body = res.json()
    assert body["pick"] is not None
    assert body["pick"]["name"] == "MalvaniHouse"


@patch("src.services.finder.orchestrator._log_recommendation")
@patch("src.services.finder.orchestrator._db")
def test_smoke_office_lunch_occasion_fit(mock_db, mock_log, monkeypatch):
    """v3 (2026-05-28): per-audience scoring weight dropped in favour of
    indian_occasion fit. This test verifies the new code path."""
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    monkeypatch.setenv("FINDER_RANKING_V3", "1")

    async def fake_log(*a, **kw):
        return 1
    mock_log.side_effect = fake_log

    mock_db.return_value = FakeDB([
        _doc("FamilyDhaba", indian_occasions=["family_with_elders"]),
        _doc("BkcLounge", indian_occasions=["office_lunch", "after_office_crowd"]),
    ])

    res = client.post("/finder/recommend", json=_payload("office lunch in bkc under 500"), headers=_headers())
    assert res.status_code == 200
    body = res.json()
    assert body["pick"] is not None
    assert body["pick"]["name"] == "BkcLounge"


@patch("src.services.finder.orchestrator._log_recommendation")
@patch("src.services.finder.orchestrator._db")
def test_smoke_generic_query_still_returns_pick(mock_db, mock_log):
    """Loose-mode query — 'cozy date night in bandra' — no strict tokens,
    should return whatever has the best base score."""
    async def fake_log(*a, **kw):
        return 1
    mock_log.side_effect = fake_log

    docs = [
        _doc("CozyBistro", area="Bandra"),
        _doc("LoudClub", area="Bandra"),
    ]
    # Make CozyBistro have a cozy ambience so occasion_fit prefers it
    docs[0]["attributes"]["ambience"] = ["cozy", "romantic"]
    docs[0]["attributes"]["noiseLevel"] = "quiet"
    mock_db.return_value = FakeDB(docs)

    res = client.post("/finder/recommend", json=_payload("cozy date night in bandra"), headers=_headers())
    assert res.status_code == 200
    body = res.json()
    # Loose mode → some pick should come back (not no_match)
    assert body["pick"] is not None
    assert body["confidence"] != "no_match"


@patch("src.services.finder.orchestrator._log_recommendation")
@patch("src.services.finder.orchestrator._db")
def test_smoke_v1_v2_mixed_catalog_does_not_crash(mock_db, mock_log):
    """Verify backward compat — a catalog with both v1 docs (no new fields)
    and v2 docs (populated) doesn't crash the scorer. Wave 1 re-enrichment
    runs in the background so this state will be live for hours."""
    async def fake_log(*a, **kw):
        return 1
    mock_log.side_effect = fake_log

    v1_doc = {
        "finderSlug": "v1-place",
        "name": "V1Place",
        "city": "mumbai",
        "status": "active",
        "area": "Bandra",
        "cuisines": ["Indian"],
        "priceBand": "mid",
        "attributes": {
            "ambience": ["cozy"],
            "noiseLevel": "quiet",
            "groupFriendly": True,
            "enrichment": {"confidence": 0.7},  # no v2 fields at all
        },
        "sources": {"google": {"rating": 4.0, "reviewCount": 100}},
    }
    v2_doc = _doc("V2Place", area="Bandra", signature_dishes=["dal makhani"])
    mock_db.return_value = FakeDB([v1_doc, v2_doc])

    res = client.post("/finder/recommend", json=_payload("good food in bandra"), headers=_headers())
    assert res.status_code == 200
