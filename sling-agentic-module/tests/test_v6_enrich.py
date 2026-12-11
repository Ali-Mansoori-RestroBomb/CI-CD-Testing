from src.ingest.schemas import EnrichedAttributes
from src.ingest.enrich_vibe import (
    _to_attrs, _ALLERGEN_VOCAB, _HEALTH_VOCAB, _GOOD_FOR_MOOD_VOCAB,
)


def test_schema_has_v6_fields_with_defaults():
    a = EnrichedAttributes()
    assert a.allergen_signals == [] and a.health_signals == []
    assert a.must_try_dish is None and a.good_for_mood == []
    a2 = EnrichedAttributes(allergen_signals=["nuts"], health_signals=["high_protein"],
                            must_try_dish="kulfi falooda", good_for_mood=["comfort_food"])
    assert a2.allergen_signals == ["nuts"] and a2.must_try_dish == "kulfi falooda"


def test_vocabs_have_expected_values():
    for v in ("nuts","dairy","gluten","shellfish","egg","soy"):
        assert v in _ALLERGEN_VOCAB
    for v in ("high_protein","grilled_not_fried","salad_bowl","low_carb_friendly","healthy_options","light_meal"):
        assert v in _HEALTH_VOCAB
    for v in ("comfort_food","celebratory","casual_hang","work_friendly","quiet_conversation"):
        assert v in _GOOD_FOR_MOOD_VOCAB


def test_to_attrs_builds_v6_fields_and_cleans_vocab():
    data = {"allergen_signals": ["nuts","dairy","NOT_REAL"],   # unknown dropped
            "health_signals": ["high_protein","bogus"],
            "must_try_dish": "mutton seekh kebab",
            "good_for_mood": ["comfort_food","junk"]}
    a = _to_attrs(data, "anthropic", [])
    assert a.allergen_signals == ["nuts","dairy"]
    assert a.health_signals == ["high_protein"]
    assert a.must_try_dish == "mutton seekh kebab"
    assert a.good_for_mood == ["comfort_food"]
    assert a.enrichment.schema_version == "v7"


def test_to_attrs_v6_neutral_when_absent():
    a = _to_attrs({}, "anthropic", [])
    assert a.allergen_signals == [] and a.health_signals == []
    assert a.must_try_dish is None and a.good_for_mood == []
