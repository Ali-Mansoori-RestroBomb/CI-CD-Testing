from src.services.finder import scoring


def test_bayes_rating_shrinks_and_caps_volume():
    # A 200-review 4.6 gem vs a 2000-review 4.1 chain: the gem should score higher.
    gem = scoring._bayes_rating(4.6, 200)
    chain = scoring._bayes_rating(4.1, 2000)
    assert gem > chain
    # Normalised into 0..1 over the 3.0–5.0 band.
    assert 0.0 <= chain <= 1.0 and 0.0 <= gem <= 1.0


def test_bayes_rating_neutral_when_missing():
    assert scoring._bayes_rating(None, 0) == 0.0
    assert scoring._bayes_rating(0, 0) == 0.0


def test_gap_discount_flags_inflated_headline():
    # Headline 4.1 but the read reviews imply 2.2 (Kansar-style) → big discount.
    attrs = {"sample_implied_rating": 2.2}
    sources = {"google": {"rating": 4.1}}
    assert scoring._gap_discount(attrs, sources) > 0.5


def test_gap_discount_zero_when_aligned_or_missing():
    # Sample agrees with (or beats) the headline → no discount.
    assert scoring._gap_discount({"sample_implied_rating": 4.4}, {"google": {"rating": 4.3}}) == 0.0
    # Missing either side → neutral.
    assert scoring._gap_discount({}, {"google": {"rating": 4.3}}) == 0.0
    assert scoring._gap_discount({"sample_implied_rating": 3.0}, {"google": {}}) == 0.0


def test_distribution_penalty_flags_too_clean_high_volume():
    # 3000 reviews, only 5 low-star (0.17%) → manufactured.
    clean = {"reviewHistogram": {"1": 2, "2": 3, "3": 20, "4": 900, "5": 2075}}
    assert scoring._distribution_penalty(clean) == 1.0


def test_distribution_penalty_zero_for_healthy_or_lowvolume():
    # Kansar-style healthy tail (11% low) → no penalty.
    healthy = {"reviewHistogram": {"1": 96, "2": 68, "3": 166, "4": 467, "5": 747}}
    assert scoring._distribution_penalty(healthy) == 0.0
    # Below the volume floor → never penalised (new/small places).
    assert scoring._distribution_penalty({"reviewHistogram": {"5": 40}}) == 0.0
    # No histogram → neutral.
    assert scoring._distribution_penalty({}) == 0.0


def test_footfall_lift_from_popular_times():
    pt = {"Mon": [0, 0, 10, 80, 90, 40], "Tue": [0, 0, 20, 70, 100, 30]}
    val = scoring._footfall_lift({"google": {"popularTimes": pt}})
    assert 0.0 < val <= 1.0


def test_footfall_neutral_when_absent():
    assert scoring._footfall_lift({"google": {}}) == 0.0
    assert scoring._footfall_lift({}) == 0.0


from src.models.finder import StructuredQuery


def _doc(slug, rating, count, love=0.0, gem=0.0, implied=None, hist=None, serves=None):
    return {
        "finderSlug": slug, "name": slug, "area": "Mira Road", "priceBand": "mid",
        "cuisines": ["Ice cream shop"], "geo": {},
        "reviewHistogram": hist or {},
        "attributes": {
            "genuine_love": love, "gem_signal": gem, "sample_implied_rating": implied,
            "serves_as": serves or [], "enrichment": {"confidence": 0.7},
        },
        "sources": {"google": {"rating": rating, "reviewCount": count, "fetchedAt": None}},
    }


def test_gem_outranks_inflated_chain():
    q = StructuredQuery(raw="ice cream in mira road")
    gem = _doc("gem", 4.6, 180, love=0.85, gem=0.8, implied=4.6)
    chain = _doc("chain", 4.1, 2200, love=0.1, gem=0.0, implied=2.2,
                 hist={"1": 2, "2": 3, "3": 20, "4": 900, "5": 1500})
    sg = scoring.score_one(gem, q)["score"]
    sc = scoring.score_one(chain, q)["score"]
    assert sg > sc


def test_review_intelligence_neutral_for_unenriched():
    # A doc with none of the v4 fields must still score without error.
    q = StructuredQuery(raw="dinner in bandra")
    bare = {"finderSlug": "x", "name": "X", "area": "Bandra", "priceBand": "mid",
            "cuisines": ["Restaurant"], "geo": {}, "attributes": {}, "sources": {"google": {}}}
    out = scoring.score_one(bare, q)
    assert isinstance(out["score"], float)


def test_stage_c_genuine_love_flips_order():
    """Two docs identical except genuine_love — the loved one MUST win. Isolates
    the Stage-C term so no pre-existing penalty can incidentally pass this."""
    q = StructuredQuery(raw="dinner in bandra")
    base = {"finderSlug": "a", "name": "A", "area": "Bandra", "priceBand": "mid",
            "cuisines": ["Restaurant"], "geo": {},
            "attributes": {"genuine_love": 0.0, "enrichment": {"confidence": 0.8}},
            "sources": {"google": {"rating": 4.2, "reviewCount": 200}}}
    loved = {**base, "finderSlug": "b", "name": "B",
             "attributes": {**base["attributes"], "genuine_love": 0.9}}
    assert scoring.score_one(loved, q)["score"] > scoring.score_one(base, q)["score"]


def test_stage_c_gap_discount_drops_inflated():
    """Two docs identical except sample_implied_rating — the one whose read
    reviews imply far below its headline (inflated) MUST score lower. Isolates
    the post-confidence gap_discount term."""
    q = StructuredQuery(raw="dinner in bandra")
    base = {"finderSlug": "a", "name": "A", "area": "Bandra", "priceBand": "mid",
            "cuisines": ["Restaurant"], "geo": {},
            "attributes": {"sample_implied_rating": 4.3, "enrichment": {"confidence": 0.8}},
            "sources": {"google": {"rating": 4.4, "reviewCount": 300}}}
    inflated = {**base, "finderSlug": "b", "name": "B",
                "attributes": {**base["attributes"], "sample_implied_rating": 2.0}}
    assert scoring.score_one(inflated, q)["score"] < scoring.score_one(base, q)["score"]
