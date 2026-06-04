"""Non-food category exclusion — keep real-estate/gym/salon/etc. out of food results.

Regression for: a doc tagged "Real Estate Builders & Construction Company"
("What's Up Mumbai") ranked #2 for a pasta query.
"""
from src.models.finder import StructuredQuery
from src.services.finder.orchestrator import _is_food_doc, build_base_filter


def test_excludes_real_estate():
    assert _is_food_doc({"cuisines": ["Real Estate Builders & Construction Company"]}) is False


def test_keeps_legit_food():
    for c in [
        ["Cafe"],
        ["Bakery"],
        ["Restaurant"],
        ["Ice cream shop"],
        ["Sweet shop"],
        ["Bar", "Lounge"],
        ["Fast food restaurant"],
        ["Dhaba"],
    ]:
        assert _is_food_doc({"cuisines": c}) is True, c


def test_keeps_mixed_food_plus_nonfood():
    # has a real food tag → keep
    assert _is_food_doc({"cuisines": ["Cafe", "Hardware store"]}) is True


def test_excludes_pure_non_restaurant_food_services():
    # Regression: 'gujarati thali' returned 'Desi Savory tiffin services'
    # (a Tiffin Service Provider — you can't go eat there).
    for c in [["Tiffin Service Provider"], ["Tiffin center"], ["Caterer"],
              ["Catering service"], ["Dabba service"]]:
        assert _is_food_doc({"cuisines": c}) is False, c


def test_keeps_restaurant_that_also_offers_tiffin():
    # A real eatery that ALSO lists a tiffin/catering tag stays (the food tag wins).
    assert _is_food_doc({"cuisines": ["Gujarati restaurant", "Tiffin center"]}) is True
    assert _is_food_doc({"cuisines": ["Vegetarian restaurant", "Caterer"]}) is True


def test_empty_cuisines_kept():
    # unknown → don't over-exclude (keep; other signals rank it)
    assert _is_food_doc({"cuisines": []}) is True
    assert _is_food_doc({}) is True


def test_excludes_other_non_food_categories():
    for c in [
        ["Gym"],
        ["Fitness center"],
        ["Beauty salon"],
        ["Spa"],
        ["Hospital"],
        ["Pharmacy"],
        ["Chemist"],
        ["Bank"],
        ["ATM"],
        ["School"],
        ["College"],
        ["Hardware store"],
        ["Electronics store"],
        ["Mobile phone store"],
        ["Jewellery store"],
        ["Optician"],
        ["Supermarket"],
        ["Grocery store"],
        ["Petrol pump"],
        ["Automobile repair shop"],
        ["Service center"],
        ["Temple"],
        ["Church"],
        ["Mosque"],
        ["Stadium"],
        ["Coworking space"],
        ["Software company"],
        ["Apartment building"],
        ["Residency"],
        ["Cooperative society"],
    ]:
        assert _is_food_doc({"cuisines": c}) is False, c


def test_food_categories_with_store_suffix_safe():
    # "store" only as a suffix should not catch legit food shops.
    for c in [["Sweet shop"], ["Ice cream shop"], ["Coffee shop"]]:
        assert _is_food_doc({"cuisines": c}) is True, c


def test_keywords_not_caught_as_substrings():
    # Defensive: legit food categories must never trip the non-food regex.
    for c in [
        ["Restaurant"],
        ["Cafe"],
        ["Bakery"],
        ["Bar"],
        ["Food court"],
        ["Hotel"],  # Indian "hotel" == eatery
        ["Mess"],   # canteen-style eatery — kept (not a delivery-only service)
        # NOTE: ["Tiffin service"] is now intentionally DROPPED — see
        # test_excludes_pure_non_restaurant_food_services.
        ["Pizza restaurant"],
        ["Seafood restaurant"],
        ["South Indian restaurant"],
    ]:
        assert _is_food_doc({"cuisines": c}) is True, c


def test_build_base_filter_has_non_food_exclusion():
    q = StructuredQuery(raw="pasta", area="Bandra")
    f = build_base_filter(q)
    # The exclusion is a Mongo clause: cuisines must NOT $elemMatch a non-food regex.
    found = False
    for clause in f.get("$and", []):
        cu = clause.get("cuisines")
        if isinstance(cu, dict) and "$not" in cu:
            em = cu["$not"].get("$elemMatch", {})
            if "$regex" in em:
                found = True
    assert found, f"non-food exclusion clause missing from {f}"
