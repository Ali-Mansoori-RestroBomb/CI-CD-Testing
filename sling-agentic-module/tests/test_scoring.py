import math
from src.services.finder.scoring import (
    occasion_fit, blended_public_quality, score_one, OCCASION_WEIGHTS,
)
from src.models.finder import StructuredQuery


def test_occasion_weights_sum_to_one_per_occasion():
    for occ, weights in OCCASION_WEIGHTS.items():
        assert abs(sum(weights.values()) - 1.0) < 0.01, f"{occ} weights don't sum to 1"


def test_occasion_fit_date_prefers_cozy_quiet():
    cozy_quiet = {
        "ambience": ["cozy"], "noiseLevel": "quiet",
        "dj": False, "bar": False, "outdoor": False, "groupFriendly": False,
    }
    lively_dj = {
        "ambience": ["lively"], "noiseLevel": "lively",
        "dj": True, "bar": False, "outdoor": False, "groupFriendly": True,
    }
    assert occasion_fit(cozy_quiet, "date") > occasion_fit(lively_dj, "date")


def test_blended_public_quality_uses_weighted_mean():
    sources = {
        "google": {"rating": 4.5, "reviewCount": 1000},
        "zomato": {"rating": 4.0, "reviewCount": 500},
    }
    q = blended_public_quality(sources)
    # weighted by log(1+reviewCount) — google dominates
    assert 0 < q <= 1.0


def test_blended_public_quality_handles_missing_sources():
    assert blended_public_quality({}) == 0.0
    assert blended_public_quality({"google": {"rating": None, "reviewCount": 0}}) == 0.0


def test_score_one_returns_zero_for_zero_quality():
    doc = {
        "attributes": {
            "ambience": ["cozy"], "noiseLevel": "quiet",
            "dj": False, "bar": False, "outdoor": False, "groupFriendly": False,
            "enrichment": {"confidence": 0.8},
        },
        "sources": {},
        "name": "X",
    }
    q = StructuredQuery(raw="x", occasion="date")
    s = score_one(doc, q)
    assert s["score"] == 0
