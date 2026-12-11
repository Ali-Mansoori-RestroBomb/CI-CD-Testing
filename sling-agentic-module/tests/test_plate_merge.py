from src.services.finder.orchestrator import _merge_plate
from src.models.finder import StructuredQuery, RecommendRequest


def test_merge_adds_profile_dietary_and_allergens():
    q = StructuredQuery(raw="biryani in bandra", dietary_strict=["pure_veg"], avoid_allergens=[])
    req = RecommendRequest(rawQuery="biryani in bandra", dietary=["jain_available"], avoidAllergens=["nuts"])
    _merge_plate(q, req)
    assert set(q.dietary_strict) == {"pure_veg", "jain_available"}
    assert q.avoid_allergens == ["nuts"]


def test_merge_noop_without_profile():
    q = StructuredQuery(raw="x", dietary_strict=["pure_veg"])
    req = RecommendRequest(rawQuery="x")
    _merge_plate(q, req)
    assert q.dietary_strict == ["pure_veg"] and q.avoid_allergens == []
