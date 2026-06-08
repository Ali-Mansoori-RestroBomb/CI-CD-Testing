"""Cost-free rules derivation of dish / dietary / category tags from data we
already have (reviews + Google about-panel + name + cuisines). Pure functions —
no DB, no LLM, no network. Output goes under attributes.derived.* and NEVER
overwrites the v7 LLM enrichment (see scripts/derive_tags.py)."""
import re
from collections import Counter

DERIVED_VERSION = 1


def derive_dishes(reviews: list[dict], dish_vocab, min_mentions: int = 2) -> dict:
    """Count how many reviews mention each dish (case-insensitive substring).
    must_try_dish = the single most-mentioned dish; signature_dishes = dishes
    mentioned in >= min_mentions reviews (most-mentioned first). Substring match
    is fine here — the vocab is curated, mostly-distinctive dish names."""
    vocab = [d.lower() for d in dish_vocab if d]
    counts: Counter = Counter()
    reviews_with_a_dish = 0
    for r in (reviews or []):
        text = (r.get("text") or "").lower()
        if not text:
            continue
        named = {d for d in vocab if d in text}
        if named:
            reviews_with_a_dish += 1
            counts.update(named)
    if not counts:
        return {"signature_dishes": [], "must_try_dish": None, "review_dish_count": 0}
    ordered = [d for d, _ in counts.most_common()]
    signature = [d for d in ordered if counts[d] >= min_mentions]
    return {
        "signature_dishes": signature,
        "must_try_dish": ordered[0],
        "review_dish_count": reviews_with_a_dish,
    }


# (tag, regex) over cuisines + name. Whole-ish word; case-insensitive.
_DIET_TEXT_SIGNALS = [
    ("pure_veg",        re.compile(r"pure[\s-]*veg|vegetarian|shudh|sattvic|udupi|\bveg\b", re.I)),
    ("jain_available",  re.compile(r"\bjain\b", re.I)),
    ("vegan_options",   re.compile(r"\bvegan\b", re.I)),
    ("halal_certified", re.compile(r"\bhalal\b", re.I)),
    ("no_onion_garlic", re.compile(r"no onion(\s*,?\s*no)? garlic|without onion garlic|swaminarayan", re.I)),
]
# review-text phrases that count as an EXPLICIT dietary mention.
_DIET_REVIEW_SIGNALS = [
    ("jain_available",  re.compile(r"jain (food|menu|thali|options|available)", re.I)),
    ("vegan_options",   re.compile(r"vegan (food|menu|options|friendly)", re.I)),
    ("halal_certified", re.compile(r"\bhalal\b", re.I)),
    ("pure_veg",        re.compile(r"pure veg|only vegetarian|100% veg", re.I)),
    ("no_onion_garlic", re.compile(r"no onion (no )?garlic|jain (no onion|without)", re.I)),
]
# Google about-panel `dietary` values → our tags.
_ABOUT_DIET_MAP = {
    "vegetarian_options": "pure_veg", "vegan_options": "vegan_options",
    "halal_food": "halal_certified", "jain_food": "jain_available",
}


def derive_dietary(doc: dict) -> dict:
    """Union dietary tags from Google cuisines + name + about-panel + reviews.
    Jain/vegan imply pure_veg. Confidence 'high' when there is an explicit
    Google/name/about signal (or >=2 review mentions); 'low' for a single review
    mention; None when nothing fires (e.g. a clearly non-veg place)."""
    g = (doc.get("sources") or {}).get("google") or {}
    name = (doc.get("name") or "")
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or []))
    hay = f"{name} {cuis}"
    # A 'Non-Vegetarian' place, OR one whose name/cuisines clearly indicate MEAT
    # (kebab/chicken/seafood/...), is NOT a veg/jain kitchen — guard so a stray
    # 'pure veg options' review never tags it pure_veg/jain.
    non_veg = bool(re.search(
        r"non[\s-]*veg|\b(chicken|mutton|kebab|kabab|seafood|prawns?|crab|fish|meat)\b", hay, re.I))

    tags: set[str] = set()
    strong = False  # an explicit (non-review) signal

    for tag, rx in _DIET_TEXT_SIGNALS:
        if rx.search(hay):
            tags.add(tag); strong = True

    for v in (g.get("attributes") or {}).get("dietary") or []:
        mapped = _ABOUT_DIET_MAP.get(str(v).lower())
        if mapped:
            tags.add(mapped); strong = True

    review_hits = 0
    blob = " ".join((r.get("text") or "") for r in (g.get("reviews") or []))
    for tag, rx in _DIET_REVIEW_SIGNALS:
        if rx.search(blob):
            tags.add(tag); review_hits += 1

    # jain / vegan imply pure_veg
    if tags & {"jain_available", "vegan_options"}:
        tags.add("pure_veg")

    # Safety-critical: a 'Non-Vegetarian' / 'Veg & Non-Veg' place is never a veg or
    # jain kitchen, regardless of the 'vegetarian'/'veg' substring or implied tag.
    if non_veg:
        tags.discard("pure_veg")
        tags.discard("jain_available")

    if not tags:
        return {"dietary_nuance": [], "dietary_confidence": None}
    confidence = "high" if (strong or review_hits >= 2) else "low"
    return {"dietary_nuance": sorted(tags), "dietary_confidence": confidence}


# category → regex over name + cuisines + reviews. Targets the categories Google
# barely tags (chaat 0 / street food 17) plus a few useful ones.
_CATEGORY_SIGNALS = [
    ("chaat",       re.compile(r"\bchaat\b|pani puri|sev puri|bhel|dahi puri|ragda", re.I)),
    ("street_food", re.compile(r"street food|pani puri|sev puri|vada pav|pav bhaji|misal|frankie|roll center|khau galli", re.I)),
    ("seafood",     re.compile(r"seafood|fish curry|prawns|koliwada|malvani|mangalorean|gomantak", re.I)),
    ("dessert",     re.compile(r"dessert|ice cream|kulfi|falooda|mithai|sweets", re.I)),
    ("bakery",      re.compile(r"bakery|patisserie|cake shop", re.I)),
    ("cafe",        re.compile(r"\bcafe\b|coffee", re.I)),
    ("bbq",         re.compile(r"barbecue|\bbbq\b|grill house|sigri", re.I)),
]


def derive_categories(doc: dict) -> list[str]:
    """Category tags from name + cuisines + reviews — fills the categories Google
    leaves untagged (chaat / street food). Returns [] when none fire."""
    g = (doc.get("sources") or {}).get("google") or {}
    name = doc.get("name") or ""
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or []))
    reviews = " ".join((r.get("text") or "") for r in (g.get("reviews") or []))
    hay = f"{name} {cuis} {reviews}"
    return [tag for tag, rx in _CATEGORY_SIGNALS if rx.search(hay)]


from src.services.finder.query_understanding import DISH_DICTIONARY


def derive_tags(doc: dict, dish_vocab=None) -> dict:
    """Bundle all derivations for one doc. `version` is stamped; `at` is filled
    by the batch runner (pure here → set to None so the function stays
    deterministic/clock-free)."""
    vocab = dish_vocab if dish_vocab is not None else DISH_DICTIONARY
    g = (doc.get("sources") or {}).get("google") or {}
    out = derive_dishes(g.get("reviews") or [], vocab)
    out.update(derive_dietary(doc))
    out["categories"] = derive_categories(doc)
    out["version"] = DERIVED_VERSION
    out["at"] = None
    return out


def enriched_or_derived(doc: dict, field: str):
    """Read a field preferring the v7 LLM value (attributes.<field>) and falling
    back to the derived value (attributes.derived.<field>). Empty list / empty
    string / None on the LLM side counts as 'absent'."""
    a = doc.get("attributes") or {}
    val = a.get(field)
    if val not in (None, "", [], {}):
        return val
    return (a.get("derived") or {}).get(field)
