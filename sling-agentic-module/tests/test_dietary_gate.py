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
