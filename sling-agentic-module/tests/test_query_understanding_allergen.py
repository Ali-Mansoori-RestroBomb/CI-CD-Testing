from src.services.finder.query_understanding import _rules_avoid_allergens


def test_allergic_to_phrasings():
    assert "nuts" in _rules_avoid_allergens("places with no nuts, i'm allergic to peanuts")
    assert "shellfish" in _rules_avoid_allergens("seafood place but shellfish allergy")
    assert "gluten" in _rules_avoid_allergens("gluten free food in bandra")
    assert "dairy" in _rules_avoid_allergens("lactose intolerant, no dairy")


def test_no_allergen_phrasing_is_empty():
    assert _rules_avoid_allergens("best biryani in bandra") == []
