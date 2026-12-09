"""(a) dish→cuisine fallback: a named dish routes to its CUISINE so a relevant
place surfaces instead of no_match when the v7 dish data is thin. Tests the pure
rules layer (no LLM)."""
from src.services.finder.query_understanding import _rules_descriptor_expansion


def _cuis(q):
    return _rules_descriptor_expansion(q)[1]


def test_common_dish_routes_to_cuisine():
    assert "north indian" in _cuis("best dal makhani in powai")
    assert "vietnamese" in _cuis("pho in bandra")
    assert "portuguese" in _cuis("peri peri chicken in bandra")
    assert "cafe" in _cuis("pancakes for breakfast in bandra")
    assert "south indian" in _cuis("appam stew in matunga")
    assert "mexican" in _cuis("nachos in lower parel")
    assert "street food" in _cuis("samosa in dadar")
    assert "japanese" in _cuis("ramen in powai")


def test_dish_fallback_is_cuisine_only_no_hard_filter():
    # CUISINE-ONLY — the expansion must NOT add signature_dish_tokens (which
    # would trigger the hard attributes.signature_dishes filter).
    dishes, _ = _rules_descriptor_expansion("dal makhani in powai")
    assert "dal makhani" not in dishes


def test_vague_query_adds_no_false_cuisine():
    assert _cuis("good place in bandra") == []
    assert _cuis("nice spot near me") == []
