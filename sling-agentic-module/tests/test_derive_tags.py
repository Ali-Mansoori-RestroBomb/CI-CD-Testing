from src.ingest.derive_tags import derive_dishes

VOCAB = ["chicken biryani", "biryani", "mutton biryani", "butter chicken", "dal makhani", "paneer tikka"]
REVIEWS = [
    {"text": "The chicken biryani here is the best, came for biryani again", "rating": 5},
    {"text": "Loved the biryani and the butter chicken", "rating": 5},
    {"text": "biryani was good, dal makhani too", "rating": 4},
    {"text": "Nice ambience, great service", "rating": 4},  # names no dish
]


def test_must_try_is_the_most_mentioned_dish():
    out = derive_dishes(REVIEWS, VOCAB)
    # 'biryani' appears in 3 reviews → most mentioned
    assert out["must_try_dish"] == "biryani"


def test_signature_dishes_are_those_mentioned_at_least_twice():
    out = derive_dishes(REVIEWS, VOCAB, min_mentions=2)
    assert "biryani" in out["signature_dishes"]
    # butter chicken (1) and dal makhani (1) are below the threshold
    assert "dal makhani" not in out["signature_dishes"]


def test_review_dish_count_counts_reviews_naming_any_dish():
    out = derive_dishes(REVIEWS, VOCAB)
    assert out["review_dish_count"] == 3  # the 4th names no dish


def test_no_reviews_is_empty():
    out = derive_dishes([], VOCAB)
    assert out == {"signature_dishes": [], "must_try_dish": None, "review_dish_count": 0}


from src.ingest.derive_tags import derive_dietary


def test_pure_veg_from_google_cuisine():
    doc = {"name": "Sharma Bhojnalaya", "cuisines": ["Vegetarian restaurant", "North Indian restaurant"],
           "sources": {"google": {}}}
    out = derive_dietary(doc)
    assert "pure_veg" in out["dietary_nuance"]
    assert out["dietary_confidence"] == "high"  # explicit Google tag


def test_jain_from_name_and_review():
    doc = {"name": "Jain Bhojnalay", "cuisines": ["Restaurant"],
           "sources": {"google": {"reviews": [{"text": "great jain food, full jain menu available"}]}}}
    out = derive_dietary(doc)
    assert "jain_available" in out["dietary_nuance"]
    assert "pure_veg" in out["dietary_nuance"]  # jain implies veg


def test_vegan_from_about_panel():
    doc = {"name": "Greens", "cuisines": ["Cafe"],
           "sources": {"google": {"attributes": {"dietary": ["vegan_options", "vegetarian_options"]}}}}
    out = derive_dietary(doc)
    assert "vegan_options" in out["dietary_nuance"]


def test_non_veg_place_has_no_dietary_tag():
    doc = {"name": "Hitchki", "cuisines": ["Bar", "Cocktail bar"],
           "sources": {"google": {"reviews": [{"text": "great cocktails and chicken wings"}]}}}
    out = derive_dietary(doc)
    assert out["dietary_nuance"] == []
    assert out["dietary_confidence"] is None


def test_non_vegetarian_restaurant_is_NOT_tagged_pure_veg():
    # SAFETY: 'Non Vegetarian Restaurant' contains the 'vegetarian' substring but
    # is a meat place — must never be tagged pure_veg/jain.
    doc = {"name": "Khane Khas", "cuisines": ["Non Vegetarian Restaurant", "North Indian restaurant"],
           "sources": {"google": {}}}
    out = derive_dietary(doc)
    assert "pure_veg" not in out["dietary_nuance"]
    assert "jain_available" not in out["dietary_nuance"]


def test_veg_and_nonveg_place_is_NOT_pure_veg():
    doc = {"name": "Family Dhaba (Veg & Non-Veg)", "cuisines": ["Indian restaurant"],
           "sources": {"google": {}}}
    out = derive_dietary(doc)
    assert "pure_veg" not in out["dietary_nuance"]


def test_meat_place_not_tagged_pure_veg_even_with_veg_review():
    # SAFETY: a kebab place whose reviews mention 'pure veg options' must NOT be
    # tagged pure_veg (the real Riah's Kebab Biryani bug).
    doc = {"name": "Riah's Kebab Biryani", "cuisines": ["Kebab shop", "Biryani restaurant"],
           "sources": {"google": {"reviews": [{"text": "great kebabs, also pure veg options available"}]}}}
    out = derive_dietary(doc)
    assert "pure_veg" not in out["dietary_nuance"]
    assert "jain_available" not in out["dietary_nuance"]


from src.ingest.derive_tags import derive_categories


def test_chaat_and_street_food_from_name_and_reviews():
    doc = {"name": "Elco Pani Puri Centre", "cuisines": ["Fast food restaurant"],
           "sources": {"google": {"reviews": [{"text": "best pani puri and sev puri, classic chaat"}]}}}
    cats = derive_categories(doc)
    assert "chaat" in cats
    assert "street_food" in cats


def test_seafood_from_cuisine():
    doc = {"name": "Gajalee", "cuisines": ["Seafood restaurant", "Malvani"], "sources": {"google": {}}}
    assert "seafood" in derive_categories(doc)


def test_generic_place_no_special_category():
    doc = {"name": "Hitchki", "cuisines": ["Bar"], "sources": {"google": {}}}
    assert derive_categories(doc) == []


from src.ingest.derive_tags import derive_tags, enriched_or_derived

DOC = {
    "name": "Jain Bhojnalay", "cuisines": ["Vegetarian restaurant"],
    "sources": {"google": {"reviews": [
        {"text": "best dal makhani, jain menu available, paneer tikka too", "rating": 5},
        {"text": "dal makhani was great", "rating": 5},
    ]}},
    "attributes": {"signature_dishes": ["paneer butter masala"]},  # the v7 LLM field
}


def test_derive_tags_bundles_all_with_provenance():
    d = derive_tags(DOC)
    assert d["must_try_dish"] == "dal makhani"
    assert "pure_veg" in d["dietary_nuance"] and "jain_available" in d["dietary_nuance"]
    assert "version" in d and "at" in d  # provenance keys present


def test_enriched_or_derived_prefers_llm_then_derived():
    doc = dict(DOC); doc["attributes"] = dict(doc["attributes"])
    doc["attributes"]["derived"] = derive_tags(DOC)
    # signature_dishes exists on the LLM field → prefer it
    assert enriched_or_derived(doc, "signature_dishes") == ["paneer butter masala"]
    # must_try_dish is ONLY on derived → fall back
    assert enriched_or_derived(doc, "must_try_dish") == "dal makhani"
