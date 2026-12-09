from scripts.derive_tags import build_derived_update

DOC = {
    "finderSlug": "x", "name": "Jain Bhojnalay", "cuisines": ["Vegetarian restaurant"],
    "sources": {"google": {"reviews": [{"text": "dal makhani and jain menu", "rating": 5},
                                        {"text": "dal makhani again", "rating": 5}]}},
    "attributes": {"genuine_love": 0.7},
}


def test_update_sets_only_attributes_derived():
    upd = build_derived_update(DOC, now_iso="2026-06-08T00:00:00Z")
    keys = list(upd["$set"].keys())
    assert keys == ["attributes.derived"]               # nothing else touched
    d = upd["$set"]["attributes.derived"]
    assert d["must_try_dish"] == "dal makhani"
    assert "jain_available" in d["dietary_nuance"]
    assert d["at"] == "2026-06-08T00:00:00Z"  # stamped by the runner


def test_update_never_overwrites_llm_fields():
    upd = build_derived_update(DOC, now_iso="2026-06-08T00:00:00Z")
    # the v7 attributes (genuine_love) must NOT appear in the $set
    assert "attributes.genuine_love" not in upd["$set"]
    assert "attributes" not in upd["$set"]  # only the nested attributes.derived key
