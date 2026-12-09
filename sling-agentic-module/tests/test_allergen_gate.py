from src.services.finder.allergen_gate import _allergen_clause, allergen_confirm
from src.models.finder import StructuredQuery


def test_none_when_no_allergen():
    assert _allergen_clause(StructuredQuery(raw="biryani")) is None


def test_excludes_docs_that_use_the_allergen():
    c = _allergen_clause(StructuredQuery(raw="no nuts", avoid_allergens=["nuts"]))
    assert c == {"attributes.allergen_signals": {"$nin": ["nuts"]}}


def test_confirm_is_always_set_when_allergen_named():
    msg = allergen_confirm(StructuredQuery(raw="no nuts", avoid_allergens=["nuts"]))
    assert msg is not None and "nuts" in msg.lower()
    assert allergen_confirm(StructuredQuery(raw="biryani")) is None
