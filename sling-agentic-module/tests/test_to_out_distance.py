"""_to_out surfaces the scorer's haversine distance onto the card payload."""
from src.services.finder.orchestrator import _to_out


def _doc(score=None):
    d = {
        "finderSlug": "test-diner-bandra",
        "name": "Test Diner",
        "area": "Bandra West",
        "cuisines": ["North Indian"],
        "priceBand": "mid",
        "perHeadInr": 600,
        "attributes": {"signature_dishes": ["Dal Makhani"]},
        "sources": {"google": {"placeId": "ChIJtest", "rating": 4.3, "reviewCount": 120}},
        "geo": {"coordinates": [72.83, 19.06]},
    }
    if score is not None:
        d["_score"] = score
    return d


def test_distance_surfaced_and_rounded():
    out = _to_out(_doc(score={"score": 5.0, "distance_km": 1.234}))
    assert out.distanceKm == 1.2   # rounded to 1 decimal


def test_distance_none_when_unscored():
    # Area-only / anonymous query — no _score on the doc.
    assert _to_out(_doc()).distanceKm is None


def test_distance_none_when_user_location_unknown():
    # Scored, but the scorer left distance_km None (no GPS in the query).
    out = _to_out(_doc(score={"score": 5.0, "distance_km": None}))
    assert out.distanceKm is None
