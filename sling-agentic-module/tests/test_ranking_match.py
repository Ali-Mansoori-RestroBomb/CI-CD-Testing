import json
from pathlib import Path
from src.models.finder import StructuredQuery
from src.services.finder.ranking.match import dish_centrality, match_strength, cuisine_fit

CAT = {d["finderSlug"]: d for d in json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())}


def test_dish_centrality_must_try_is_one():
    assert dish_centrality(CAT["biryani-specialist-bandra"], {"biryani"}) == 1.0


def test_dish_centrality_signature_is_point_eight():
    assert dish_centrality(CAT["hitchki-bkc"], {"pizza"}) == 0.8


def test_dish_centrality_miss_is_zero():
    assert dish_centrality(CAT["hitchki-bkc"], {"biryani"}) == 0.0


def test_match_strength_specialist_beats_bar_on_biryani():
    q = StructuredQuery(raw="biryani in bandra", area="bandra", signature_dish_tokens=["biryani"])
    assert match_strength(CAT["biryani-specialist-bandra"], q) >= 0.9
    assert match_strength(CAT["hitchki-bkc"], q) <= 0.2


def test_match_strength_vague_is_one_for_all():
    q = StructuredQuery(raw="good place in bandra", area="bandra")
    assert match_strength(CAT["hitchki-bkc"], q) == 1.0
    assert match_strength(CAT["biryani-specialist-bandra"], q) == 1.0


def test_price_adjectives_do_not_collapse_match():
    # 'mehenga'/'fancy' are NOT food — they must not flip has_food and zero
    # match_strength for every doc (the bagel-shop-for-every-query collapse).
    # With no structured food token this is a vague/price query → quality+price
    # decide, and the premium intent lifts the luxe place over the cheap one.
    q = StructuredQuery(raw="mehenga fancy dinner in bandra", area="bandra", price_intent="premium")
    luxe = {"name": "L", "cuisines": ["Fine dining restaurant"], "attributes": {"price_tier": "luxury"}}
    cheap = {"name": "C", "cuisines": ["Cafe"], "attributes": {"price_tier": "value"}}
    assert match_strength(luxe, q) > 0.0
    assert match_strength(luxe, q) > match_strength(cheap, q)


def test_cuisine_fit_full_token_does_not_leak_fragment():
    # 'south indian' must match the South-Indian place, NOT a North-Indian
    # (biryani) place via the fragment 'indian'.
    q = StructuredQuery(raw="x", cuisine_tokens=["south indian"])
    assert cuisine_fit(CAT["mysore-thatte-bandra"], q) == 1.0
    assert cuisine_fit(CAT["biryani-specialist-bandra"], q) == 0.0


def test_match_strength_south_indian_lands_the_south_indian_place():
    q = StructuredQuery(raw="south indian in bandra", area="bandra", cuisine_tokens=["south indian"])
    assert match_strength(CAT["mysore-thatte-bandra"], q) >= 0.9
    assert match_strength(CAT["biryani-specialist-bandra"], q) <= 0.65


def test_south_indian_fragment_does_not_leak_to_north_indian():
    # I1 guard: 'indian' (a component of the cuisine_token) is NOT mined as a
    # separate term, so a North-Indian (biryani) place gets 0 on 'south indian'.
    from src.services.finder.ranking.match import query_food_terms, dish_centrality
    q = StructuredQuery(raw="south indian in bandra", area="bandra", cuisine_tokens=["south indian"])
    assert query_food_terms(q) == {"south indian"}
    assert dish_centrality(CAT["biryani-specialist-bandra"], query_food_terms(q)) == 0.0


def test_vibe_query_takes_vibe_path_not_food():
    # I2 guard: occasion set + only vibe words in raw → must NOT route through the
    # food path (which would give every doc match 0). A romantic place beats a loud one.
    romantic = {"name": "R", "cuisines": ["Italian"], "attributes": {"ambience": ["romantic", "cozy"]}}
    loud = {"name": "L", "cuisines": ["Italian"], "attributes": {"ambience": ["lively"], "dj": True}}
    q = StructuredQuery(raw="romantic date night", area="bandra", occasion="date")
    assert match_strength(romantic, q) > match_strength(loud, q)


def test_dish_centrality_uses_derived_when_llm_absent():
    # No v7 signature/must_try on attributes, but derive_tags wrote derived.must_try
    doc = {
        "name": "Lucky Biryani", "cuisines": ["Restaurant"],
        "attributes": {"derived": {"must_try_dish": "chicken biryani",
                                   "signature_dishes": ["chicken biryani", "raan"]}},
    }
    assert dish_centrality(doc, {"biryani"}) == 1.0   # via derived must_try (fuzzy)


def test_dish_centrality_prefers_llm_over_derived():
    doc = {
        "name": "X", "cuisines": ["Restaurant"],
        "attributes": {"must_try_dish": "dal makhani",                 # v7 LLM
                       "derived": {"must_try_dish": "chicken biryani"}},  # derived
    }
    # LLM must_try is 'dal makhani' → 'biryani' should NOT score 1.0 off the derived field
    assert dish_centrality(doc, {"dal makhani"}) == 1.0
    assert dish_centrality(doc, {"biryani"}) < 1.0
