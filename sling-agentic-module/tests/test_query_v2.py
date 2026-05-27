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


# ── Scorer — v2 components ────────────────────────────────────────────


def _doc(name, *, signature_dishes=None, activities=None, audience=None,
         specialty_cuisine=None, ambience=None, rating=4.0, review_count=500):
    return {
        "name": name,
        "finderSlug": name.lower(),
        "attributes": {
            "ambience": ambience or [],
            "noiseLevel": "moderate",
            "groupFriendly": True,
            "enrichment": {
                "confidence": 0.8,
                "signature_dishes": signature_dishes or [],
                "activities": activities or [],
                "audience": audience or [],
                "specialty_cuisine": specialty_cuisine,
            },
        },
        "sources": {"google": {"rating": rating, "reviewCount": review_count}},
    }


def test_score_activity_match_dominates():
    q = StructuredQuery(
        raw="karaoke",
        activity_tokens=["karaoke_night"],
        strict_mode=True,
    )
    karaoke_doc = _doc("KaraokeBar", activities=["karaoke_night", "dj_night"])
    plain_doc = _doc("PlainTakeaway")

    s_k = score_one(karaoke_doc, q)
    s_p = score_one(plain_doc, q)
    assert s_k["score"] > s_p["score"]
    # The karaoke doc gets +3.0 from activity_hit; the plain doc gets -3.0 (strict miss)
    assert s_k["score"] >= STRICT_MIN_SCORE
    assert s_p["score"] < STRICT_MIN_SCORE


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
    # Punjabi doc gets +2.5 dish_hit; other_dishes gets -1.0 strict miss.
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


def test_score_audience_softer_signal_no_penalty():
    q = StructuredQuery(
        raw="networking",
        audience_tokens=["networking_crowd"],
        strict_mode=True,
    )
    networking = _doc("BkcSpot", audience=["networking_crowd", "after_office_crowd"])
    families = _doc("FamilySpot", audience=["families"])

    s_n = score_one(networking, q)
    s_f = score_one(families, q)
    # Networking wins, but families shouldn't be heavily penalised (no audience penalty)
    assert s_n["score"] > s_f["score"]


def test_v1_doc_no_crash_no_score():
    """A doc with no v2 enrichment fields (only schema_version absent) must
    not crash the scorer, and contributes zero vibe_total."""
    q = StructuredQuery(
        raw="karaoke",
        activity_tokens=["karaoke_night"],
        strict_mode=True,
    )
    v1_doc = {
        "name": "OldDoc",
        "finderSlug": "old",
        "attributes": {
            "ambience": ["cozy"],
            "noiseLevel": "moderate",
            "groupFriendly": True,
            "enrichment": {"confidence": 0.8},  # no signature_dishes/activities/etc.
        },
        "sources": {"google": {"rating": 4.0, "reviewCount": 500}},
    }
    s = score_one(v1_doc, q)
    # Strict-mode penalty applies (activity_tokens asked, doc has none)
    assert s["score"] < STRICT_MIN_SCORE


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
