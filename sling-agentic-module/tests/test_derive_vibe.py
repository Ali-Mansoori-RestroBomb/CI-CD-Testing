"""Rules-first enrichment: derive_vibe mining + the dish-sentiment window +
enrich_rules_only (the $0 EnrichedAttributes path for low-review docs)."""
from src.ingest.derive_tags import derive_dishes, derive_vibe, derive_categories
from src.ingest.enrich_vibe import enrich_rules_only


def _cdoc(name, cuisines, review_texts):
    return {"name": name, "cuisines": cuisines,
            "sources": {"google": {"reviews": [{"text": t} for t in review_texts]}}}


def test_identity_category_ignores_review_only_mentions():
    # an Asian place whose reviews merely mention pizza must NOT become a pizza
    # result (the Donna Deli bug — identity matches name/cuisines, not reviews)
    doc = _cdoc("Donna Deli", ["Asian restaurant"],
                ["great asian food, the pizza on weekends is decent", "noodles + pizza, both ok"])
    assert "pizza" not in derive_categories(doc)


def test_identity_category_matches_name_no_reviews():
    doc = _cdoc("UK14 Ice Cream", ["Restaurant"], [])
    assert "ice cream" in derive_categories(doc)


def test_serves_category_still_uses_reviews():
    # "known for chaat" is a fair serves-signal even without it in the name
    doc = _cdoc("Sharma Snacks", ["Restaurant"],
                ["the chaat here is amazing", "best pani puri and sev puri in the area"])
    assert "chaat" in derive_categories(doc)


def _doc(reviews, attrs=None):
    return {"sources": {"google": {
        "reviews": [{"text": t} for t in reviews],
        **({"attributes": attrs} if attrs else {}),
    }}}


def test_dish_sentiment_window_skips_complaints():
    vocab = ["biryani", "kebab"]
    reviews = [
        {"text": "the biryani was the worst I've had, avoid it. kebab was great"},
        {"text": "kebab is a must try here"},
        {"text": "biryani was stale and disappointing"},
    ]
    out = derive_dishes(reviews, vocab)
    # kebab praised twice → signature; biryani only appears in complaint windows → dropped
    assert out["must_try_dish"] == "kebab"
    assert "biryani" not in out["signature_dishes"]


def test_dish_positive_mention_still_counts():
    vocab = ["dal makhani"]
    reviews = [{"text": "loved the dal makhani"}, {"text": "dal makhani is rich and creamy"}]
    out = derive_dishes(reviews, vocab)
    assert out["must_try_dish"] == "dal makhani"


def test_derive_vibe_ambience_and_occasions():
    doc = _doc([
        "such a cozy and intimate place, perfect date spot",
        "very cozy interiors, romantic candle light dinner",
        "came here for our anniversary, lovely",
        "live music on weekends was a treat",
    ])
    v = derive_vibe(doc)
    assert "cozy" in v["ambience"]
    assert "romantic" in v["ambience"]
    assert "anniversary_couple" in v["indian_occasions"]
    assert "live_music" in v["activities"] and v["live_music"] is True
    assert v["noise_level"] == "lively"   # live music outranks the cozy words


def test_derive_vibe_negatives_and_quiet():
    doc = _doc([
        "quiet and peaceful place for conversation",
        "calm ambience, quiet, great for a peaceful meal",
        "service was slow, waited 40 minutes",
        "slow service again on my second visit",
    ])
    v = derive_vibe(doc)
    assert "slow_service" in v["negative_signals"]
    assert v["noise_level"] == "quiet"


def test_derive_vibe_thresholds_block_one_off_mood_words():
    # a single 'cozy' mention must NOT tag the place (min 2 reviews for ambience)
    v = derive_vibe(_doc(["kind of cozy I guess", "food was good"]))
    assert "cozy" not in v["ambience"]


def test_enrich_rules_only_shape():
    doc = _doc([
        "cozy place, great for a date",
        "cozy and romantic, loved the candle light",
        "pure veg restaurant, jain options available",
    ])
    attrs = enrich_rules_only(doc)
    assert attrs.enrichment.source == "rules-v2"
    assert 0 < attrs.enrichment.confidence < 1
    assert attrs.enrichment.enriched_at is not None
    assert "cozy" in attrs.ambience
    # prose stays empty — rules can count, not write
    assert attrs.review_synthesis is None
