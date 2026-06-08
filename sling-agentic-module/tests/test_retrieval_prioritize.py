from src.services.finder.orchestrator import _prioritize_clause
from src.models.finder import StructuredQuery


def test_clause_matches_cuisines_categories_and_dishes():
    q = StructuredQuery(raw="chaat in dadar", area="dadar", cuisine_tokens=["chaat", "street food"],
                        signature_dish_tokens=["pani puri"])
    clause = _prioritize_clause(q)
    assert clause is not None
    ors = clause["$or"]
    fields = {list(c.keys())[0] for c in ors}
    assert "cuisines" in fields
    assert "attributes.derived.categories" in fields
    assert ("attributes.signature_dishes" in fields
            or "attributes.derived.signature_dishes" in fields)


def test_clause_none_for_vague_query():
    q = StructuredQuery(raw="good place in dadar", area="dadar")
    assert _prioritize_clause(q) is None
