from src.services.finder.scoring import _volume_confidence, score_one
from src.models.finder import StructuredQuery


def _doc(slug, rating, count, love=0.0, gem=0.0):
    return {
        "finderSlug": slug, "name": slug, "area": "Mira Road", "priceBand": "mid",
        "cuisines": ["Restaurant"], "geo": {},
        "reviewHistogram": {},
        "attributes": {
            "genuine_love": love, "gem_signal": gem,
            "enrichment": {"confidence": 0.7},
        },
        "sources": {"google": {"rating": rating, "reviewCount": count, "fetchedAt": None}},
    }


def _q(raw="best pasta near me"):
    return StructuredQuery(raw=raw)


def test_volume_confidence_monotone_and_bounds():
    assert _volume_confidence(0) == 0.0 or _volume_confidence(0) < 0.05
    assert 0 < _volume_confidence(15) < _volume_confidence(200) < _volume_confidence(5000) <= 1.0
    assert _volume_confidence(15) < 0.25      # tiny place heavily discounted
    assert _volume_confidence(2000) > 0.9     # high-volume place ~full credit


def test_volume_confidence_handles_none():
    # An unrated / unreviewed place must not keep full genuine_love.
    assert _volume_confidence(None) < 0.05


def test_volume_gate_high_volume_beats_tiny_at_equal_love():
    """Two docs with the SAME genuine_love (0.75) — the high-volume one MUST
    win because the tiny one's text-love is volume-discounted (fraud guard)."""
    q = _q()
    tiny = _doc("tiny", 4.9, 20, love=0.75, gem=0.75)
    busy = _doc("busy", 4.5, 2000, love=0.75, gem=0.75)
    s_tiny = score_one(tiny, q)["score"]
    s_busy = score_one(busy, q)["score"]
    assert s_busy > s_tiny
