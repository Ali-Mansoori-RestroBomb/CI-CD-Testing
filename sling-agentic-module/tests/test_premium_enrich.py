from src.ingest.schemas import EnrichedAttributes
from src.ingest.enrich_vibe import _to_attrs, _SERVES_AS_VOCAB, _clean_price_tier


def test_schema_has_price_fields_default_none():
    a = EnrichedAttributes()
    assert a.price_tier is None and a.price_per_head_inr is None
    a2 = EnrichedAttributes(price_tier="luxury", price_per_head_inr=3500)
    assert a2.price_tier == "luxury" and a2.price_per_head_inr == 3500


def test_serves_as_vocab_has_premium_tags():
    for v in ("fine_dining", "date_night", "special_occasion"):
        assert v in _SERVES_AS_VOCAB


def test_clean_price_tier_guards_vocab():
    assert _clean_price_tier("luxury") == "luxury"
    assert _clean_price_tier("PREMIUM") == "premium"
    assert _clean_price_tier("bogus") is None
    assert _clean_price_tier(None) is None


def test_to_attrs_builds_price_fields_and_v5():
    data = {"price_tier": "luxury", "price_per_head_inr": 3500,
            "serves_as": ["fine_dining", "date_night"], "signature_dishes": ["tasting menu"]}
    a = _to_attrs(data, "anthropic", [])
    assert a.price_tier == "luxury" and a.price_per_head_inr == 3500
    assert "fine_dining" in a.serves_as
    assert a.enrichment.schema_version == "v5"


def test_to_attrs_neutral_when_price_absent():
    a = _to_attrs({}, "anthropic", [])
    assert a.price_tier is None and a.price_per_head_inr is None
