from src.services.finder.dietary_gate import _dietary_clause
from src.models.finder import StructuredQuery


def _fields(clause):
    """Flatten the nested $and/$or to the set of doc fields referenced."""
    out = set()
    def walk(c):
        for k, v in c.items():
            if k in ("$and", "$or"):
                for sub in v:
                    walk(sub)
            else:
                out.add(k)
    walk(clause)
    return out


def test_none_when_no_dietary():
    assert _dietary_clause(StructuredQuery(raw="biryani in bandra")) is None


def test_pure_veg_matches_llm_derived_cuisine_and_name():
    c = _dietary_clause(StructuredQuery(raw="veg", dietary_strict=["pure_veg"]))
    f = _fields(c)
    assert {"attributes.dietary_nuance", "attributes.derived.dietary_nuance",
            "cuisines", "name"} <= f


def test_jain_is_lenient_includes_pure_veg():
    c = _dietary_clause(StructuredQuery(raw="jain", dietary_strict=["jain_available"]))
    import json
    blob = json.dumps(c)
    assert "jain_available" in blob and "pure_veg" in blob


def test_multiple_diets_are_anded():
    c = _dietary_clause(StructuredQuery(raw="x", dietary_strict=["pure_veg", "vegan_options"]))
    assert "$and" in c and len(c["$and"]) == 2


from src.services.finder.dietary_gate import dietary_confirm


def test_confirm_jain_when_matched_only_via_pure_veg():
    q = StructuredQuery(raw="jain", dietary_strict=["jain_available"])
    doc = {"name": "Sharma Veg", "cuisines": ["Vegetarian restaurant"],
           "attributes": {"dietary_nuance": ["pure_veg"]}}
    assert dietary_confirm(doc, q) is not None
    doc2 = {"name": "Jain Bhojnalay", "cuisines": ["Vegetarian restaurant"],
            "attributes": {"dietary_nuance": ["jain_available", "pure_veg"]}}
    assert dietary_confirm(doc2, q) is None


def test_no_confirm_for_pure_veg_query():
    q = StructuredQuery(raw="veg", dietary_strict=["pure_veg"])
    doc = {"name": "Sharma Veg", "cuisines": ["Vegetarian restaurant"],
           "attributes": {"dietary_nuance": ["pure_veg"]}}
    assert dietary_confirm(doc, q) is None


def test_pure_veg_cuisine_regex_rejects_non_vegetarian():
    # SAFETY: the Mongo cuisines regex must not match a meat place via the
    # 'vegetarian' substring of 'Non Vegetarian Restaurant'.
    import re as _re
    from src.services.finder.dietary_gate import _CUISINE_RX
    rx = _CUISINE_RX["pure_veg"]
    assert _re.search(rx, "Non Vegetarian Restaurant", _re.I) is None
    assert _re.search(rx, "Non-Vegetarian Restaurant", _re.I) is None
    assert _re.search(rx, "Vegetarian restaurant", _re.I) is not None
    assert _re.search(rx, "Pure Veg Restaurant", _re.I) is not None


def test_pure_veg_name_regex_rejects_jain_surname_nonveg():
    # SAFETY: a Jain-surname meat place must not pass the pure_veg name arm.
    import re as _re
    from src.services.finder.dietary_gate import _NAME_RX
    rx = _NAME_RX["pure_veg"]
    assert _re.search(rx, "Jain Chicken Center", _re.I) is None
    assert _re.search(rx, "Shudh Veg Bhojnalay", _re.I) is not None


def test_veg_gate_carries_non_veg_exclusion_but_halal_does_not():
    import json
    # veg/jain/vegan gates must carry the $nor meat-exclusion net
    assert "$nor" in json.dumps(_dietary_clause(StructuredQuery(raw="x", dietary_strict=["pure_veg"])))
    assert "$nor" in json.dumps(_dietary_clause(StructuredQuery(raw="x", dietary_strict=["jain_available"])))
    # halal is a MEAT diet — it must NOT get the veg meat-exclusion
    assert "$nor" not in json.dumps(_dietary_clause(StructuredQuery(raw="x", dietary_strict=["halal_certified"])))
