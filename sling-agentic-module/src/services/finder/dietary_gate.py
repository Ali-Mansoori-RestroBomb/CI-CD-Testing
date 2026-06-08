"""Asymmetric, never-violate dietary gate. Each requested diet is satisfied by
the UNION of LLM tags, cost-free derived tags, Google cuisine, and the name —
so it works on sparse data (jain 2%) without no_match-ing everywhere, while a
non-veg place is never matched as veg (the derive_tags pass already refuses to
tag a 'Non-Vegetarian' place pure_veg). Jain is lenient (also matches pure-veg)
and flagged for confirmation; vegan/halal stay strict."""
from src.models.finder import StructuredQuery

# tag → (cuisine regex, name regex). dietary_nuance (LLM + derived) is matched
# by the tag value directly.
_CUISINE_RX = {
    "pure_veg": "vegetarian|pure veg", "jain_available": "jain",
    "vegan_options": "vegan", "halal_certified": "halal",
}
_NAME_RX = {
    "pure_veg": "shudh|sattvic|udupi|pure veg|jain", "jain_available": "jain",
    "vegan_options": "vegan", "halal_certified": "halal",
}


def _one_tag_or(tag: str) -> dict:
    ors: list[dict] = [
        {"attributes.dietary_nuance": tag},
        {"attributes.derived.dietary_nuance": tag},
    ]
    if tag in _CUISINE_RX:
        ors.append({"cuisines": {"$elemMatch": {"$regex": _CUISINE_RX[tag], "$options": "i"}}})
    if tag in _NAME_RX:
        ors.append({"name": {"$regex": _NAME_RX[tag], "$options": "i"}})
    # Lenient: a Jain ask on 2%-coverage data would no_match everywhere, so also
    # admit pure-veg places (flagged 'confirm Jain' at response time).
    if tag == "jain_available":
        ors.append({"attributes.dietary_nuance": "pure_veg"})
        ors.append({"attributes.derived.dietary_nuance": "pure_veg"})
    return {"$or": ors}


def _dietary_clause(q: StructuredQuery) -> dict | None:
    """Mongo $and of per-tag $or clauses (doc must satisfy every requested diet).
    None when the query names no strict diet (non-veg → no filter, the asymmetry)."""
    tags = [t for t in (q.dietary_strict or []) if t]
    if not tags:
        return None
    return {"$and": [_one_tag_or(t) for t in tags]}
