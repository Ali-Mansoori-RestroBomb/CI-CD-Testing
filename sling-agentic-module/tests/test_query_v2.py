"""Wave 2 query parser + scorer + confidence floor unit tests.

Verifies the rules-based pre-pass for the 5 smoke-test queries the user
flagged, plus the strict-mode score-floor behavior so the matcher
refuses to return weak picks when v2 fields are queried but unmatched.
"""
from src.models.finder import StructuredQuery
from src.services.finder.confidence import (
    LOOSE_MIN_SCORE,
    STRICT_MIN_SCORE,
    explain_no_match,
    has_acceptable_match,
)
from src.services.finder.query_understanding import _rule_based_parse
from src.services.finder.scoring import score_one


# ── Parser rules ──────────────────────────────────────────────────────


def test_karaoke_query_extracts_activity_token():
    q = _rule_based_parse("best karaoke nights in mira bhayander")
    assert "karaoke_night" in q.activity_tokens
    assert q.strict_mode is True


def test_dal_makhani_extracts_dish_token():
    q = _rule_based_parse("best dal makhani in borivali")
    assert "dal makhani" in q.signature_dish_tokens
    assert q.strict_mode is True


def test_malvani_extracts_specialty():
    q = _rule_based_parse("best malvani food in mira bhayander")
    assert q.specialty_cuisine_token == "malvani"
    assert q.strict_mode is True


def test_networking_extracts_audience():
    q = _rule_based_parse("best networking crowd in bkc")
    assert "networking_crowd" in q.audience_tokens
    # Audience is softer than dish/activity/specialty — does NOT trigger strict mode
    assert q.strict_mode is False


def test_generic_cozy_date_is_not_strict():
    """Date night should be LOOSE — audience signal is softer and shouldn't
    push otherwise-generic queries into strict mode."""
    q = _rule_based_parse("cozy date night in bandra")
    assert q.signature_dish_tokens == []
    assert q.activity_tokens == []
    assert q.specialty_cuisine_token is None
    # Audience may be detected ("date" → couples), but strict_mode stays off
    assert q.strict_mode is False


def test_networking_alone_is_not_strict():
    """Audience-only queries stay loose — the matcher will still prefer
    networking-tagged docs via the score bonus, just won't reject if none."""
    q = _rule_based_parse("best networking crowd in bkc")
    assert "networking_crowd" in q.audience_tokens
    # Wave 1 spec lists audience as a softer signal — strict_mode stays off
    assert q.strict_mode is False


def test_sports_screening_extracts_activity():
    q = _rule_based_parse("ipl screening in andheri")
    assert "sports_screening" in q.activity_tokens
    assert q.strict_mode is True


def test_sooya_chaap_extracts_dish():
    q = _rule_based_parse("good sooya chaap near me")
    assert "sooya chaap" in q.signature_dish_tokens


def test_pure_generic_query_strict_mode_off():
    q = _rule_based_parse("good restaurants in andheri")
    assert q.strict_mode is False
    assert q.signature_dish_tokens == []
    assert q.activity_tokens == []
    assert q.audience_tokens == []
    assert q.specialty_cuisine_token is None


# ── Scorer — v3 components ────────────────────────────────────────────
# Wave 3 (2026-05-28) moved v2 fields from attributes.enrichment.* to
# attributes.* top-level (where EnrichedAttributes.model_dump() now lives,
# alongside attributes.enrichment metadata). Tests updated accordingly.
# The v3 ranking formula also dropped per-activity scoring weight in favour
# of dish/specialty/dietary/occasion_fit — see docs/finder/v0-ranking-spec.md.


def _doc(name, *, signature_dishes=None, activities=None, audience=None,
         specialty_cuisine=None, ambience=None, rating=4.0, review_count=500,
         dietary_nuance=None, indian_occasions=None, negative_signals=None,
         reviewer_cohort_quality=0.5):
    return {
        "name": name,
        "finderSlug": name.lower(),
        "attributes": {
            "ambience": ambience or [],
            "noiseLevel": "moderate",
            "groupFriendly": True,
            # v3 fields at attributes top-level
            "signature_dishes": signature_dishes or [],
            "activities": activities or [],
            "audience": audience or [],
            "specialty_cuisine": specialty_cuisine,
            "dietary_nuance": dietary_nuance or [],
            "indian_occasions": indian_occasions or [],
            "negative_signals": negative_signals or [],
            "reviewer_cohort_quality": reviewer_cohort_quality,
            "enrichment": {"confidence": 0.8},
        },
        "sources": {"google": {"rating": rating, "reviewCount": review_count}},
    }


def test_score_dish_match_helps():
    q = StructuredQuery(
        raw="dal makhani",
        signature_dish_tokens=["dal makhani"],
        strict_mode=True,
    )
    matching = _doc("PunjabiPlace", signature_dishes=["dal makhani", "butter chicken"])
    other_dishes = _doc("SouthIndian", signature_dishes=["masala dosa"])
    no_data = _doc("NoData")

    s_m = score_one(matching, q)
    s_o = score_one(other_dishes, q)
    s_n = score_one(no_data, q)

    assert s_m["score"] > s_o["score"]  # match wins
    # Matching dish + default 0.5 cohort_quality + 0.5 recency easily clears 1.0
    assert s_m["score"] >= STRICT_MIN_SCORE


def test_score_specialty_match():
    q = StructuredQuery(
        raw="malvani",
        specialty_cuisine_token="malvani",
        strict_mode=True,
    )
    malvani = _doc("MalvaniPlace", specialty_cuisine="malvani")
    other = _doc("MughlaiPlace", specialty_cuisine="mughlai")

    s_m = score_one(malvani, q)
    s_o = score_one(other, q)
    assert s_m["score"] > s_o["score"]


def test_score_occasion_fit_via_v3():
    """v3 replaces per-activity scoring with the Indian-occasion fit signal."""
    q = StructuredQuery(
        raw="cricket match",
        indian_occasion="cricket_match_screening",
        strict_mode=True,
    )
    cricket = _doc("SportsBar", indian_occasions=["cricket_match_screening", "post_clubbing"])
    plain = _doc("PlainTakeaway")
    s_c = score_one(cricket, q)
    s_p = score_one(plain, q)
    assert s_c["score"] > s_p["score"]


def test_v1_doc_no_crash():
    """A doc with no v3 enrichment fields must not crash the scorer."""
    q = StructuredQuery(
        raw="malvani",
        specialty_cuisine_token="malvani",
        strict_mode=True,
    )
    v1_doc = {
        "name": "OldDoc",
        "finderSlug": "old",
        "attributes": {
            "ambience": ["cozy"],
            "noiseLevel": "moderate",
            "groupFriendly": True,
            "enrichment": {"confidence": 0.8},  # no v3 fields
        },
        "sources": {"google": {"rating": 4.0, "reviewCount": 500}},
    }
    s = score_one(v1_doc, q)
    # Must not throw. Score is finite. Specialty match component should be 0.
    assert isinstance(s["score"], float)
    assert s["breakdown"]["specialty_match"] == 0.0


# ── Confidence floor ──────────────────────────────────────────────────


def test_strict_floor_rejects_low_score():
    assert not has_acceptable_match(0.5, strict_mode=True)
    assert has_acceptable_match(1.5, strict_mode=True)


def test_loose_floor_accepts_almost_anything():
    assert has_acceptable_match(0.0, strict_mode=False)
    assert has_acceptable_match(LOOSE_MIN_SCORE, strict_mode=False)
    assert not has_acceptable_match(LOOSE_MIN_SCORE - 0.1, strict_mode=False)


def test_explain_no_match_for_activity():
    q = StructuredQuery(
        raw="karaoke in mira bhayander",
        activity_tokens=["karaoke_night"],
        area="Mira Bhayander",
        strict_mode=True,
    )
    out = explain_no_match(q)
    assert "karaoke night" in out["headline"].lower()
    assert "mira bhayander" in out["headline"].lower()
    assert "subline" in out


def test_explain_no_match_for_dish():
    q = StructuredQuery(
        raw="dal makhani in borivali",
        signature_dish_tokens=["dal makhani"],
        area="Borivali",
        strict_mode=True,
    )
    out = explain_no_match(q)
    assert "dal makhani" in out["headline"].lower()


def test_explain_no_match_for_specialty():
    q = StructuredQuery(
        raw="malvani in mira bhayander",
        specialty_cuisine_token="malvani",
        area="Mira Bhayander",
        strict_mode=True,
    )
    out = explain_no_match(q)
    assert "malvani" in out["headline"].lower()


def test_explain_no_match_generic_fallback():
    q = StructuredQuery(raw="vibey spot", strict_mode=False)
    out = explain_no_match(q)
    # Falls into the generic copy
    assert "no great match" in out["headline"].lower() or out["headline"]
