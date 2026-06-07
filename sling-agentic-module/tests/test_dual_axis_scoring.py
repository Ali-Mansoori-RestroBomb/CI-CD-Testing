"""P4 — dual-axis ranking: experience_fit + bidirectional price_fit.

Both axes are independent, post-confidence additive boosts.
Both are zero-by-default for plain value-segment queries.
"""
from src.models.finder import StructuredQuery
from src.services.finder import scoring


def _doc(slug, tier, serves=None, ambience=None, love=0.5):
    return {"finderSlug": slug, "name": slug, "area": "Bandra", "priceBand": "mid",
            "cuisines": ["Restaurant"], "geo": {},
            "attributes": {"price_tier": tier, "serves_as": serves or [],
                           "ambience": ambience or [], "genuine_love": love,
                           "enrichment": {"confidence": 0.8}},
            "sources": {"google": {"rating": 4.3, "reviewCount": 200}}}


def test_cheap_fine_dining_lifts_value():
    q = StructuredQuery(raw="cheap fine dining in bandra", price_intent="cheap")
    value_fd = _doc("value_fd", "value", serves=["fine_dining", "date_night"])
    luxe_fd = _doc("luxe_fd", "luxury", serves=["fine_dining", "date_night"])
    assert scoring.score_one(value_fd, q)["score"] > scoring.score_one(luxe_fd, q)["score"]


def test_money_no_object_lifts_luxury():
    q = StructuredQuery(raw="money no object dinner", price_intent="premium")
    value_fd = _doc("value_fd", "value", serves=["fine_dining"])
    luxe_fd = _doc("luxe_fd", "luxury", serves=["fine_dining"])
    assert scoring.score_one(luxe_fd, q)["score"] > scoring.score_one(value_fd, q)["score"]


def test_no_price_signal_neither_tier_lifted():
    # "fine dining" with no price word → price_fit 0 for both; experience decides
    q = StructuredQuery(raw="fine dining in bandra", price_intent=None)
    value_fd = _doc("v", "value", serves=["fine_dining"])
    luxe_fd = _doc("l", "luxury", serves=["fine_dining"])
    bv = scoring.score_one(value_fd, q)["breakdown"]
    bl = scoring.score_one(luxe_fd, q)["breakdown"]
    assert bv.get("price_fit", 0.0) == 0.0 and bl.get("price_fit", 0.0) == 0.0
    # but experience_fit fired for both (both are fine_dining)
    assert bv.get("experience_fit", 0.0) > 0.0


def test_experience_fit_beats_nonexperience():
    q = StructuredQuery(raw="fine dining in bandra")
    fd = _doc("fd", "mid", serves=["fine_dining", "date_night"])
    plain = _doc("plain", "mid", serves=["full_meal"])
    assert scoring.score_one(fd, q)["score"] > scoring.score_one(plain, q)["score"]


def test_price_fit_neutral_when_tier_absent():
    q = StructuredQuery(raw="cheap dinner", price_intent="cheap")
    bare = _doc("bare", None, serves=[])
    assert scoring.score_one(bare, q)["breakdown"].get("price_fit", 0.0) == 0.0


def test_vibe_mismatch_sinks_party_bar_on_romantic():
    """An intimate ask must NOT return a loud live-music/party venue even if it
    has high trust — the romantic→party-bar bug. The quiet spot must win."""
    from src.models.finder import StructuredQuery
    q = StructuredQuery(raw="romantic date", occasion="date", mood=["romantic"])
    party = {"finderSlug": "party", "name": "Loud Lounge", "area": "Bandra", "priceBand": "mid",
             "cuisines": ["Bar", "Live music venue", "Lounge bar"], "geo": {},
             "attributes": {"noise_level": "loud", "enrichment": {"confidence": 0.8}},
             "sources": {"google": {"rating": 4.4, "reviewCount": 9000}}}
    cozy = {"finderSlug": "cozy", "name": "Quiet Bistro", "area": "Bandra", "priceBand": "mid",
            "cuisines": ["Italian restaurant"], "geo": {},
            "attributes": {"noise_level": "quiet", "ambience": ["romantic", "cozy"],
                           "enrichment": {"confidence": 0.8}},
            "sources": {"google": {"rating": 4.3, "reviewCount": 300}}}
    assert scoring.score_one(cozy, q)["score"] > scoring.score_one(party, q)["score"]


def test_vibe_mismatch_neutral_for_lively_occasion():
    """drinks/friends WANT the energy — no penalty."""
    from src.models.finder import StructuredQuery
    q = StructuredQuery(raw="drinks with friends", occasion="drinks")
    party = {"finderSlug": "p", "name": "X", "area": "Bandra", "priceBand": "mid",
             "cuisines": ["Live music venue"], "geo": {},
             "attributes": {"noise_level": "loud", "enrichment": {"confidence": 0.8}},
             "sources": {"google": {"rating": 4.4, "reviewCount": 9000}}}
    assert scoring.score_one(party, q)["breakdown"].get("vibe_mismatch", 0.0) == 0.0
