from src.models.finder import RestaurantOut


def test_restaurant_out_has_card_fields_with_defaults():
    r = RestaurantOut(slug="x", name="X", area="Bandra", cuisines=["North Indian"],
                      priceBand="mid")
    assert r.signatureDishes == []
    assert r.whyLine is None
    assert r.reason is None
    r2 = RestaurantOut(slug="y", name="Y", area="Bandra", cuisines=[], priceBand="mid",
                       signatureDishes=["Dal Makhani"], whyLine="known for Dal Makhani",
                       reason="cheaper")
    assert r2.signatureDishes == ["Dal Makhani"]
    assert r2.whyLine == "known for Dal Makhani"
    assert r2.reason == "cheaper"
