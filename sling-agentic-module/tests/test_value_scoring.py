"""Best Value (2026-06-03) — value_fit ranking term.

value_fit = genuine_love × cheapness, intent-gated. On a value query a high-love
CHEAP place beats both a high-love EXPENSIVE place AND a low-love cheap place.
Distinct from _price_fit (which only lifts low price). Neutral (0.0) without
value_intent or without price_tier (pre-v7-enrichment safe).
"""
from src.models.finder import StructuredQuery
from src.services.finder.scoring import _value_fit
from src.services.finder import scoring


def _q(value_intent):
    return StructuredQuery(raw="best value biryani", value_intent=value_intent)


def test_value_fit_rewards_love_per_rupee():
    q = _q(True)
    loved_cheap = {"genuine_love": 0.9, "price_tier": "value"}
    loved_pricey = {"genuine_love": 0.9, "price_tier": "luxury"}
    meh_cheap = {"genuine_love": 0.1, "price_tier": "value"}
    # cheaper, same love → more value
    assert _value_fit(loved_cheap, q) > _value_fit(loved_pricey, q)
    # same price, more love → more value
    assert _value_fit(loved_cheap, q) > _value_fit(meh_cheap, q)


def test_value_fit_neutral_without_intent():
    assert _value_fit({"genuine_love": 0.9, "price_tier": "value"}, _q(False)) == 0.0


def test_value_fit_neutral_without_price():
    # no price_tier → neutral (pre-v7-safe)
    assert _value_fit({"genuine_love": 0.9}, _q(True)) == 0.0


def test_value_fit_wired_into_score_one():
    """On a value query, a loved-cheap place beats a loved-luxury place, and the
    breakdown exposes the value_fit term."""
    q = StructuredQuery(raw="best value biryani in bandra", value_intent=True)
    doc_cheap = {
        "finderSlug": "cheap", "name": "cheap", "area": "Bandra",
        "priceBand": "mid", "cuisines": ["Restaurant"], "geo": {},
        "attributes": {"price_tier": "value", "genuine_love": 0.9,
                       "enrichment": {"confidence": 0.8}},
        "sources": {"google": {"rating": 4.3, "reviewCount": 200}},
    }
    doc_luxe = {**doc_cheap, "finderSlug": "luxe", "name": "luxe",
                "attributes": {"price_tier": "luxury", "genuine_love": 0.9,
                               "enrichment": {"confidence": 0.8}}}
    res_cheap = scoring.score_one(doc_cheap, q)
    res_luxe = scoring.score_one(doc_luxe, q)
    assert res_cheap["score"] > res_luxe["score"]
    assert res_cheap["breakdown"]["value_fit"] > 0.0
    assert res_luxe["breakdown"]["value_fit"] == 0.0


def test_value_fit_zero_effect_on_non_value_query():
    """Non-value query → value_fit term is 0 for every doc; identical to baseline."""
    q = StructuredQuery(raw="biryani in bandra", value_intent=False)
    doc = {
        "finderSlug": "x", "name": "x", "area": "Bandra", "priceBand": "mid",
        "cuisines": ["Restaurant"], "geo": {},
        "attributes": {"price_tier": "value", "genuine_love": 0.9,
                       "enrichment": {"confidence": 0.8}},
        "sources": {"google": {"rating": 4.3, "reviewCount": 200}},
    }
    res = scoring.score_one(doc, q)
    assert res["breakdown"]["value_fit"] == 0.0
