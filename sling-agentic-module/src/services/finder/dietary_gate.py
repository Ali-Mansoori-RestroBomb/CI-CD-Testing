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
    # SAFETY: negative lookbehind so 'Non Vegetarian Restaurant' / 'Non-Veg' is
    # NOT matched as veg by the substring 'vegetarian'.
    "pure_veg": r"(?<!non[\s-])vegetarian|pure\s*veg", "jain_available": "jain",
    "vegan_options": "vegan", "halal_certified": "halal",
}
_NAME_RX = {
    # SAFETY: 'jain' removed — a Jain-surname place ('Jain Chicken Center') is a
    # meat place; jain restaurants are covered by the jain_available arm instead.
    "pure_veg": "shudh|sattvic|udupi|pure veg", "jain_available": "jain",
    "vegan_options": "vegan", "halal_certified": "halal",
}


# SAFETY override: a clearly-MEAT place (its cuisines/name) can NEVER satisfy a
# veg/jain/vegan gate, regardless of a stray mis-tagged pure_veg signal on its
# dietary_nuance. Defence-in-depth on top of the per-arm guards + the derive_tags
# non-veg refusal (a review saying 'pure veg options' once mis-tagged a kebab place).
_NON_VEG_PATTERN = (r"\b(chicken|mutton|kebab|kabab|seafood|prawns?|crab|fish|meat|"
                    r"non[\s-]*veg|butter chicken|korean|bbq|barbecue)\b")
# Diets that must NEVER admit a meat place. no_onion_garlic is satvik/Jain in
# the Indian context → veg-only (a non-veg 'no onion garlic' place was leaking
# butter chicken for that query, 2026-06-13).
_VEG_FAMILY = {"pure_veg", "jain_available", "vegan_options", "no_onion_garlic"}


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
    # Lenient: 'halal_certified' is almost never tagged in the catalog, so a
    # strict gate no_matches EVERY "halal X" query (huge in Mumbai). Admit the
    # de-facto-halal universe — mughlai / muslim-area non-veg / middle-eastern —
    # and flag 'confirm halal' at response time. NOT in _VEG_FAMILY, so no veg
    # exclusion is applied (a halal ask wants meat).
    if tag == "halal_certified":
        ors.append({"cuisines": {"$elemMatch": {"$regex":
            r"mughlai|muslim|kebab|biryani|tandoor|middle\s*eastern|arab|afghan|persian|bohri", "$options": "i"}}})
        ors.append({"name": {"$regex":
            r"halal|zaika|sultan|noor|shalimar|jaffer|paradise|kebab|biryani|barbecue|seekh|tandoor", "$options": "i"}})
    # Lenient: 'eggless_desserts' is almost never tagged → "eggless cake"
    # no_matches. Admit bakery/dessert/cake places (most Indian bakeries do
    # eggless on request) + name signals, and flag confirm at response time.
    if tag == "eggless_desserts":
        ors.append({"cuisines": {"$elemMatch": {"$regex":
            r"bakery|cake|dessert|patisserie|sweet|confection", "$options": "i"}}})
        ors.append({"name": {"$regex": r"egg\s*less|bakery|cake|patisserie|sweets", "$options": "i"}})
    clause: dict = {"$or": ors}
    if tag in _VEG_FAMILY:
        clause = {"$and": [clause, {"$nor": [
            {"cuisines": {"$elemMatch": {"$regex": _NON_VEG_PATTERN, "$options": "i"}}},
            {"name": {"$regex": _NON_VEG_PATTERN, "$options": "i"}},
            # the v7 LLM's explicit 'serves meat' signal — trumps a stray
            # 'pure veg options' review on an ambiguous-cuisine place (e.g. an
            # 'American restaurant' that actually serves non-veg).
            {"attributes.dietary_nuance": "has_meat_options"},
        ]}]}
    return clause


def _dietary_clause(q: StructuredQuery) -> dict | None:
    """Mongo $and of per-tag $or clauses (doc must satisfy every requested diet).
    None when the query names no diet (non-veg → no filter, the asymmetry).

    SAFETY (2026-06-13): also fire on the SOFT `dietary` signal — 'veg
    restaurant' parses to dietary=['veg'] with empty dietary_strict, and was
    leaking non-veg places (a Korean restaurant #1 for 'veg restaurant'). A
    veg/jain/vegan ask must NEVER surface a meat place, so map the soft signal
    onto the strict gate tags (each carries the non-veg exclusion)."""
    tags = list(q.dietary_strict or [])
    soft = {d.lower() for d in (q.dietary or [])}
    if "veg" in soft and "pure_veg" not in tags:
        tags.append("pure_veg")
    if "vegan" in soft and "vegan_options" not in tags:
        tags.append("vegan_options")
    if "jain" in soft and "jain_available" not in tags:
        tags.append("jain_available")
    tags = [t for t in tags if t]

    # Non-veg intent (parser emits 'has_meat_options' / soft 'non-veg').
    veg_tags = [t for t in tags if t in _VEG_FAMILY]
    nonveg = ("non-veg" in soft) or ("has_meat_options" in tags)

    # CONFLICT: the diner wants BOTH veg and non-veg (a mixed group, "dono",
    # "veg aur non-veg dono") → an impossible 'pure-veg AND meat' gate that
    # no_matches. They want everything → drop the dietary filter entirely.
    if veg_tags and nonveg:
        return None

    clauses: list[dict] = []
    if veg_tags:
        clauses.extend(_one_tag_or(t) for t in veg_tags)
    elif nonveg:
        # Non-veg ONLY: don't build a sparse 'has_meat_options' strict gate — it
        # empties in veg-heavy areas and relaxes back to a VEG place ("non veg"
        # -> "Suvedyam Veg Kitchen"). Just EXCLUDE pure-veg + not-a-meal places
        # so a meat ask never lands on a veg/dessert spot; the `nonveg`
        # retrieval bias supplies the positive pull.
        clauses.append({"$nor": [
            {"cuisines": {"$elemMatch": {"$regex": r"pure\s*veg|(?<!non[\s-])vegetarian", "$options": "i"}}},
            {"name": {"$regex": r"pure\s*veg|veg kitchen|shudh|sattvic|udupi", "$options": "i"}},
            {"attributes.dietary_nuance": "pure_veg"},
            {"cuisines": {"$elemMatch": {"$regex": r"dessert|donut|doughnut|ice\s*cream|bakery|cake|sweet|juice|patisserie", "$options": "i"}}},
        ]})

    # Other strict tags (halal_certified, eggless_desserts, sattvic,
    # lacto_vegetarian, brahmin_style) still go through _one_tag_or — each
    # carries its own lenient arm. (Regression guard: the veg/nonveg refactor
    # must NOT drop these.)
    for t in tags:
        if t in _VEG_FAMILY or t == "has_meat_options":
            continue
        clauses.append(_one_tag_or(t))

    if not clauses:
        return None
    return {"$and": clauses}


import re


def _has_explicit(doc: dict, tag: str) -> bool:
    """True when the doc carries a DIRECT signal for `tag` (not the lenient
    pure-veg fallback) — used to decide whether a 'confirm with staff' flag is
    needed."""
    a = doc.get("attributes") or {}
    if tag in (a.get("dietary_nuance") or []) or tag in ((a.get("derived") or {}).get("dietary_nuance") or []):
        return True
    hay = f"{doc.get('name','')} {' '.join(str(c) for c in (doc.get('cuisines') or []))}"
    rx = _CUISINE_RX.get(tag)
    return bool(rx and re.search(rx, hay, re.I))


def dietary_confirm(doc: dict, q: StructuredQuery) -> str | None:
    """A 'confirm with staff' line when a strict diet was satisfied only via a
    weak/lenient signal (today: Jain matched via pure-veg, not an explicit Jain
    tag). None when the match is explicit or no strict diet was asked."""
    if "jain_available" in (q.dietary_strict or []) and not _has_explicit(doc, "jain_available"):
        return "Pure-veg here — confirm Jain (no onion/garlic) with staff."
    if "halal_certified" in (q.dietary_strict or []) and not _has_explicit(doc, "halal_certified"):
        return "Popular for non-veg here — confirm halal with the restaurant."
    return None
