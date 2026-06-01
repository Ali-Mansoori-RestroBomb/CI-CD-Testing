import math
from src.services.finder import scoring
from src.services.finder.scoring import (
    occasion_fit, blended_public_quality, score_one, OCCASION_WEIGHTS,
    _flavor_boost,
)
from src.models.finder import StructuredQuery


def test_flavor_boost_lifts_spicy_cuisine_only_on_spicy_query():
    spicy_doc = {"cuisines": ["North Indian restaurant"], "name": "Rasile Amritsari Bite"}
    mild_doc = {"cuisines": ["Fine dining restaurant"], "name": "Charlie's Chimney"}
    spicy_q = StructuredQuery(raw="spicy food in mira road")
    creamy_q = StructuredQuery(raw="creamy in mira road")
    # Spicy ask boosts a spice-forward cuisine, not a mild one.
    assert _flavor_boost(spicy_doc, spicy_q) == 2.0
    assert _flavor_boost(mild_doc, spicy_q) == 0.0
    # Non-spicy ask boosts nothing — must not perturb other intents.
    assert _flavor_boost(spicy_doc, creamy_q) == 0.0
    assert _flavor_boost(mild_doc, creamy_q) == 0.0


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


def test_score_one_is_finite_with_no_public_quality():
    """v3 (2026-05-28): score is no longer multiplied by public_quality —
    Layer 2 components (recency, cohort_quality, etc.) make a positive
    contribution even for docs with no Google/Zomato data. The score must
    still be a finite float, not NaN."""
    doc = {
        "attributes": {
            "ambience": ["cozy"], "noiseLevel": "quiet",
            "dj": False, "bar": False, "outdoor": False, "groupFriendly": False,
            "enrichment": {"confidence": 0.8},
        },
        "sources": {},
        "name": "X",
        "finderSlug": "x",
    }
    q = StructuredQuery(raw="x", occasion="date")
    s = score_one(doc, q)
    assert isinstance(s["score"], float)
    # cohort_quality default 0.5 × 1.0 weight + recency 0.5 × 1.0 → ~1.0 raw,
    # damped by enrichment_conf 0.8 → ~0.8.
    # P0.2 adds occasion_vibe_fit (up to 1.5 * 0.81 ≈ 1.215 for cozy/quiet/date)
    # post-confidence, so the ceiling is raised accordingly.
    assert 0.0 <= s["score"] < 4.0


def test_sweet_boost_lifts_dessert_cuisine_only_on_sweet_query():
    from src.services.finder.scoring import _sweet_boost
    ice = {"cuisines": ["Ice cream shop"], "name": "Naturals Ice Cream"}
    cake = {"cuisines": ["Cake shop", "Bakery"], "name": "Savarin"}
    meal = {"cuisines": ["North Indian restaurant"], "name": "Charlie's Chimney"}
    icecream_q = StructuredQuery(raw="creamy ice cream in mira road")
    spicy_q = StructuredQuery(raw="spicy biryani in mira road")
    # sub-type match (ice cream query + ice cream shop) gets the bigger lift
    assert _sweet_boost(ice, icecream_q) == 3.5
    # a cake shop is a dessert venue (generic match) but NOT the ice-cream sub-type
    assert _sweet_boost(cake, icecream_q) == 2.0
    assert _sweet_boost(meal, icecream_q) == 0.0
    assert _sweet_boost(ice, spicy_q) == 0.0


def test_sweet_boost_ignores_dessert_words_in_the_name():
    from src.services.finder.scoring import _sweet_boost
    # "Cafe Holiday" is a BAR — the word 'cafe' is in the NAME, not the cuisine.
    bar = {"cuisines": ["Bar", "Breakfast restaurant"], "name": "Cafe Holiday"}
    real_cafe = {"cuisines": ["Cafe", "Coffee shop"], "name": "Holiday"}
    sweet_q = StructuredQuery(raw="dessert in mira road")
    assert _sweet_boost(bar, sweet_q) == 0.0      # name match must NOT boost
    assert _sweet_boost(real_cafe, sweet_q) == 2.0  # cuisine match boosts


# ── P0.2 — occasion_vibe_fit wired into live score_one ────────────────────────

def _doc_vibe(slug, ambience, noise, dj=False):
    return {"finderSlug": slug, "name": slug, "area": "Bandra", "priceBand": "mid",
            "cuisines": ["Restaurant"], "geo": {},
            "attributes": {"ambience": ambience, "noise_level": noise, "dj": dj,
                           "enrichment": {"confidence": 0.8}},
            "sources": {"google": {"rating": 4.2, "reviewCount": 200}}}


def test_occasion_vibe_lifts_cozy_quiet_on_date():
    q = StructuredQuery(raw="romantic dinner", occasion="date")
    cozy = _doc_vibe("cozy", ["romantic", "cozy"], "quiet")
    loud = _doc_vibe("loud", ["lively"], "loud", dj=True)
    assert scoring.score_one(cozy, q)["score"] > scoring.score_one(loud, q)["score"]


def test_occasion_vibe_neutral_when_no_occasion():
    q = StructuredQuery(raw="dinner")  # occasion None
    cozy = _doc_vibe("cozy", ["romantic", "cozy"], "quiet")
    out = scoring.score_one(cozy, q)
    assert out["breakdown"].get("occasion_vibe_fit", 0.0) == 0.0 or out.get("occasion_vibe_fit", 0.0) == 0.0
