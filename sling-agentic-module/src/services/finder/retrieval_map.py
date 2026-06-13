"""One table: category intent -> $or retrieval clause over ALL evidence fields
(cuisines regex / serves_as / derived.categories / name keywords). Generalizes
the UK14 sweet-filter fix (1411bfe9) to every intent (spec §3.2). Values are
drawn from the REAL enrichment vocabularies — do not invent tags.

Closed vocabularies:
  attributes.serves_as:  from enrich_vibe._SERVES_AS_VOCAB
    dessert, ice_cream, savory_snack, street_food, full_meal, cafe,
    drinks_bar, bakery_sweet, bakery_savory, fine_dining, date_night,
    special_occasion

  attributes.derived.categories: from derive_tags._IDENTITY_CATEGORY_SIGNALS
    and _SERVES_CATEGORY_SIGNALS:
    ice cream, pizza, biryani, juice, home food, bakery, cafe,
    chaat, street_food, seafood, dessert, bbq

These are the ONLY values used in the table — verified against the real
vocab lists below.
"""
from __future__ import annotations

# ── Canonical vocabulary cross-checks (used by vocab-honesty test) ────────────

# Every serves_as value in the table must appear here.
SERVES_AS_VOCAB = {
    "dessert", "ice_cream", "savory_snack", "street_food", "full_meal",
    "cafe", "drinks_bar", "bakery_sweet", "bakery_savory",
    "fine_dining", "date_night", "special_occasion",
}

# Every derived.categories value in the table must appear here.
DERIVED_CATEGORIES_VOCAB = {
    "ice cream", "pizza", "biryani", "juice", "home food", "bakery",
    "cafe", "chaat", "street_food", "seafood", "dessert", "bbq",
}


# ── The table ─────────────────────────────────────────────────────────────────
# Each entry maps a category intent string (as emitted by the query parser via
# _DESCRIPTOR_EXPANSION keys) to a Mongo $or clause that covers all four evidence
# fields:
#   1. cuisines (always present, Google-sourced)
#   2. attributes.serves_as (LLM enrichment intent tag)
#   3. attributes.derived.categories (rules-derived category)
#   4. name (keyword regex, conservative)
#
# An intent absent from this table → enrichment_or_clause() returns None →
# orchestrator falls back to today's existing behavior.

_TABLE: dict[str, dict] = {

    # ── Dessert / ice-cream ──────────────────────────────────────────────
    # UK14-class fix (commit 1411bfe9) generalized via the table.
    "ice cream": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"ice[\s-]?cream|gelato|kulfi|falooda|frozen|sundae|creamery",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["ice_cream", "dessert", "bakery_sweet"]}},
            {"attributes.derived.categories": {"$in": ["ice cream", "dessert"]}},
            {"name": {"$regex": r"ice\s*cream|gelato|kulfi|falooda", "$options": "i"}},
        ]
    },
    "gelato": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"gelato|ice[\s-]?cream|dessert",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["ice_cream", "dessert", "bakery_sweet"]}},
            {"attributes.derived.categories": {"$in": ["ice cream", "dessert"]}},
            {"name": {"$regex": r"gelato|ice\s*cream", "$options": "i"}},
        ]
    },
    "dessert": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": (
                    r"dessert|ice[\s-]?cream|gelato|kulfi|falooda|mithai|sweet|"
                    r"bakery|cake|pastry|patisserie|waffle|creamery"
                ),
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["dessert", "ice_cream", "bakery_sweet"]}},
            {"attributes.derived.categories": {"$in": ["dessert", "ice cream", "bakery"]}},
            {"name": {"$regex": r"dessert|mithai|sweet|kulfi|falooda|cake", "$options": "i"}},
        ]
    },

    # ── Bakery / patisserie ──────────────────────────────────────────────
    "bakery": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"bakery|patisserie|cake|confection|bakers",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["bakery_sweet", "bakery_savory"]}},
            {"attributes.derived.categories": {"$in": ["bakery"]}},
            {"name": {"$regex": r"bakery|bakers|patisserie|confect", "$options": "i"}},
        ]
    },
    "patisserie": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"patisserie|bakery|french",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["bakery_sweet"]}},
            {"attributes.derived.categories": {"$in": ["bakery"]}},
            {"name": {"$regex": r"patisserie|bakery", "$options": "i"}},
        ]
    },

    # ── Cafe / coffee ────────────────────────────────────────────────────
    "cafe": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"\bcafe\b|café|coffee|roaster|bistro",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["cafe"]}},
            {"attributes.derived.categories": {"$in": ["cafe"]}},
            {"name": {"$regex": r"\bcafe\b|café|coffee\s*(house|shop|roast)", "$options": "i"}},
        ]
    },
    "coffee": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"coffee|café|\bcafe\b|roaster",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["cafe"]}},
            {"attributes.derived.categories": {"$in": ["cafe"]}},
            {"name": {"$regex": r"coffee|café|\bcafe\b", "$options": "i"}},
        ]
    },

    # ── Seafood ──────────────────────────────────────────────────────────
    "seafood": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": (
                    r"seafood|coastal|malvani|mangalorean|goan|fish|"
                    r"koliwada|prawn|crab|lobster"
                ),
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal", "street_food"]}},
            {"attributes.derived.categories": {"$in": ["seafood"]}},
            {"name": {"$regex": r"seafood|fish|prawn|koliwada|malvani|coastal", "$options": "i"}},
        ]
    },
    "fish": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"seafood|fish|coastal|malvani|mangalorean|koliwada",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.derived.categories": {"$in": ["seafood"]}},
            {"name": {"$regex": r"fish|seafood|koliwada", "$options": "i"}},
        ]
    },

    # ── BBQ / grill ──────────────────────────────────────────────────────
    "bbq": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"barbecue|\bbbq\b|grill|sigri|mangal",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.derived.categories": {"$in": ["bbq"]}},
            {"name": {"$regex": r"\bbbq\b|barbecue|grill", "$options": "i"}},
        ]
    },
    "barbecue": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"barbecue|\bbbq\b|grill|sigri",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.derived.categories": {"$in": ["bbq"]}},
            {"name": {"$regex": r"barbecue|\bbbq\b|grill", "$options": "i"}},
        ]
    },
    "grilled": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"grill|\bbbq\b|barbecue",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.derived.categories": {"$in": ["bbq"]}},
            {"name": {"$regex": r"grill|\bbbq\b|barbecue", "$options": "i"}},
        ]
    },

    # ── Healthy ──────────────────────────────────────────────────────────
    "healthy": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"health\s*food|salad|healthy",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["cafe", "full_meal"]}},
            {"attributes.derived.categories": {"$in": ["cafe"]}},
            {"name": {"$regex": r"health|salad|superfood|green|bowl", "$options": "i"}},
        ]
    },
    "protein": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"health\s*food|salad|healthy",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["cafe", "full_meal"]}},
            {"attributes.derived.categories": {"$in": ["cafe"]}},
            {"name": {"$regex": r"protein|fit|health|bowl|gym", "$options": "i"}},
        ]
    },
    "high protein": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"health\s*food|salad|healthy",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["cafe", "full_meal"]}},
            {"attributes.derived.categories": {"$in": ["cafe"]}},
            {"name": {"$regex": r"protein|fit|health|bowl", "$options": "i"}},
        ]
    },
    "salad": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"salad|health\s*food|healthy",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["cafe", "full_meal"]}},
            {"attributes.derived.categories": {"$in": ["cafe"]}},
            {"name": {"$regex": r"salad|bowl|green|fresh", "$options": "i"}},
        ]
    },

    # ── Street food / chaat ──────────────────────────────────────────────
    "street food": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"street\s*food|chaat|fast\s*food",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["street_food", "savory_snack"]}},
            {"attributes.derived.categories": {"$in": ["street_food", "chaat"]}},
            {"name": {"$regex": r"chaat|pani\s*puri|bhel|vada\s*pav|street", "$options": "i"}},
        ]
    },
    "chaat": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"chaat|street\s*food",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["street_food", "savory_snack"]}},
            {"attributes.derived.categories": {"$in": ["chaat", "street_food"]}},
            {"name": {"$regex": r"chaat|pani\s*puri|bhel|sev\s*puri", "$options": "i"}},
        ]
    },

    # ── Fast food / burger ───────────────────────────────────────────────
    "fast food": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"fast\s*food|burger|sandwich",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["street_food", "savory_snack"]}},
            {"attributes.derived.categories": {"$in": ["street_food"]}},
            {"name": {"$regex": r"burger|sandwich|wrap|roll|quick", "$options": "i"}},
        ]
    },
    "burger": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"burger|fast\s*food|american",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["street_food", "savory_snack", "full_meal"]}},
            {"attributes.derived.categories": {"$in": ["street_food"]}},
            {"name": {"$regex": r"burger|bun\s*meal", "$options": "i"}},
        ]
    },

    # ── Pizza ────────────────────────────────────────────────────────────
    "pizza": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"pizza|pizzeria|italian",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.derived.categories": {"$in": ["pizza"]}},
            {"name": {"$regex": r"pizza|pizz[ao]|ristorante", "$options": "i"}},
        ]
    },

    # ── Italian / pasta / continental ────────────────────────────────────
    # Live bug 2026-06-13: 'cheesy pasta' (cuisine_tokens=['italian',
    # 'continental']) had NO table entry → skipped retrieval narrowing → the
    # 100-doc generic Mira Road fetch buried the real pasta places (#365
    # Bistro, The Cheese Story, Rolls On Coals) under a banquet hall + Korean.
    # Narrow to places that GENUINELY do italian/pasta (dish-level or true
    # italian cuisine) — bare 'continental' is deliberately NOT in the cuisine
    # regex (too broad; it pulls every multi-cuisine place back in).
    "italian": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"italian|pizzeria|pizza|pasta",
                "$options": "i",
            }}},
            {"attributes.derived.categories": {"$in": ["pizza"]}},
            {"attributes.signature_dishes": {"$elemMatch": {
                "$regex": r"pasta|pizza|lasagn|risotto|alfredo|penne|ravioli|gnocchi",
                "$options": "i",
            }}},
            {"name": {"$regex": r"pasta|pizza|italian|pizzeria|bistro|ristorante", "$options": "i"}},
        ]
    },

    # ── Biryani ──────────────────────────────────────────────────────────
    "biryani": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"biryani|biriyani|mughlai|hyderabadi",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.derived.categories": {"$in": ["biryani"]}},
            {"name": {"$regex": r"biryani|biriyani|dum\s*rice", "$options": "i"}},
        ]
    },

    # ── Buffet ───────────────────────────────────────────────────────────
    "buffet": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"buffet|unlimited|all[\s-]?you[\s-]?can",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.derived.categories": {"$in": []}},
            {"name": {"$regex": r"buffet|unlimited|all\s*you\s*can", "$options": "i"}},
        ]
    },

    # ── Japanese / sushi / ramen ─────────────────────────────────────────
    "japanese": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"japanese|sushi|ramen|izakaya|asian",
                "$options": "i",
            }}},
            {"attributes.derived.categories": {"$in": []}},  # no japanese derived-cat in vocab
            {"attributes.signature_dishes": {"$elemMatch": {
                "$regex": r"sushi|ramen|sashimi|maki|tempura|gyoza|donburi",
                "$options": "i",
            }}},
            {"name": {"$regex": r"sushi|ramen|izakaya|japan|wasabi|teppan|nori", "$options": "i"}},
        ]
    },

    # ── Pan-Asian / Chinese / Thai / Korean / momos ──────────────────────
    "asian": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"asian|chinese|thai|korean|vietnamese|oriental|pan[\s-]?asian|tibetan|momo",
                "$options": "i",
            }}},
            {"attributes.derived.categories": {"$in": ["street_food"]}},
            {"attributes.signature_dishes": {"$elemMatch": {
                "$regex": r"momos|dim\s*sum|dumpling|noodle|ramen|pad\s*thai|kimchi|bao",
                "$options": "i",
            }}},
            {"name": {"$regex": r"asian|chinese|thai|korean|wok|momo|dragon|panda|bistro", "$options": "i"}},
        ]
    },

    # ── Rolls / frankie / kathi / wraps ──────────────────────────────────
    "rolls": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"frankie|kathi|roll|wrap|fast\s*food",
                "$options": "i",
            }}},
            {"attributes.derived.categories": {"$in": ["street_food"]}},
            {"attributes.signature_dishes": {"$elemMatch": {
                "$regex": r"\broll|frankie|frank, |kathi|wrap|shawarma|roomali",
                "$options": "i",
            }}},
            {"name": {"$regex": r"\broll|frankie|kathi|wrap|frank\b", "$options": "i"}},
        ]
    },

    # ── Gujarati / Kathiyawadi / Surti ───────────────────────────────────
    # Live bug 2026-06-13: "gujarati thali" @ Ghatkopar returned Malvani
    # (higher-rated, wrong cuisine) because there was NO gujarati entry — the
    # parser emitted the token, the table missed it, retrieval fell back to
    # generic high-rated docs. Gate to genuinely Gujarati/thali places.
    # Gate HARD to genuine Gujarati signals — a broad "thali" match pulls in
    # higher-rated Malvani/family thali places that then outrank the real
    # Gujarati spot (Khandani Rajdhani). Cuisine tag / Gujarati-specific dishes /
    # Gujarati name keywords only.
    "gujarati": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"gujarati|kathiyawadi|kathiawadi|surti",
                "$options": "i",
            }}},
            {"attributes.signature_dishes": {"$elemMatch": {
                "$regex": r"undhiyu|dhokla|thepla|fafda|khaman|handvo|gujarati\s*thali|kathiyawadi",
                "$options": "i",
            }}},
            {"attributes.derived.categories": {"$in": []}},  # no gujarati derived-cat in vocab
            {"name": {"$regex": r"gujarati|kathiyawadi|kathiawadi|surti|rajdhani|thaker|undhiyu|farsan", "$options": "i"}},
        ]
    },

    # ── Thali (regional unlimited / sit-down meal) ───────────────────────
    "thali": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"thali|gujarati|rajasthani|maharashtrian|north\s*indian|south\s*indian",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.signature_dishes": {"$elemMatch": {
                "$regex": r"thali|unlimited|bhojan|sapad|meals|undhiyu",
                "$options": "i",
            }}},
            {"name": {"$regex": r"thali|bhojanalay|bhojnalay|dining\s*hall|rasoi|meals|bhavan", "$options": "i"}},
        ]
    },

    # ── South Indian (udupi / regional: mangalorean, chettinad, andhra...) ─
    # No entry existed → "udupi"/"mangalorean"/"chettinad" had no cuisine token,
    # fell to generic and surfaced a non-veg restobar for the veg "udupi".
    "south_indian": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"south\s*indian|udupi|udipi|dosa|idli|kerala|malabar|chettinad|andhra|mangalorean|tamil|saravana",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["full_meal"]}},
            {"attributes.signature_dishes": {"$elemMatch": {
                "$regex": r"dosa|idli|uttapam|vada|filter\s*coffee|appam|sambar|rasam",
                "$options": "i",
            }}},
            {"name": {"$regex": r"udupi|udipi|south indian|dosa|idli|sagar|saravana|woodlands|cafe madras|rama nayak", "$options": "i"}},
        ]
    },

    # ── Non-veg (bare "non-veg dinner" with no cuisine) ──────────────────
    # Without this, "non-veg dinner" has no positive filter (the dietary
    # asymmetry) and returns area-best — a dessert cafe in a veg-heavy area
    # (Kandivali). Bias toward places that actually serve meat.
    "nonveg": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"mughlai|kebab|biryani|tandoor|bbq|barbecue|non[\s-]*veg|seafood|grill|arab|middle\s*eastern|kolhapuri|malvani|chicken|mutton|chinese",
                "$options": "i",
            }}},
            # a real meat signal — NOT serves_as:full_meal (that admits veg places
            # too and defeats the bias; "non-veg dinner" returned a veg cafe).
            {"attributes.dietary_nuance": {"$in": ["has_meat_options"]}},
            {"attributes.derived.categories": {"$in": ["bbq", "seafood", "biryani"]}},
            {"name": {"$regex": r"kebab|biryani|tandoor|grill|chicken|mutton|bbq|barbecue|non[\s-]*veg|mughlai", "$options": "i"}},
        ]
    },

    # ── Juice / smoothie ─────────────────────────────────────────────────
    "juice": {
        "$or": [
            {"cuisines": {"$elemMatch": {
                "$regex": r"juice|smoothie|cold\s*press|health\s*food",
                "$options": "i",
            }}},
            {"attributes.serves_as": {"$in": ["cafe", "street_food"]}},
            {"attributes.derived.categories": {"$in": ["juice"]}},
            {"name": {"$regex": r"juice|smoothie|frui?ts?|fresh", "$options": "i"}},
        ]
    },
}

# Aliases: when the descriptor expansion emits these tokens, route to the
# same table entry as the canonical key.
_ALIASES: dict[str, str] = {
    "roll":        "rolls",
    "frankie":     "rolls",
    "frankies":    "rolls",
    "kathi roll":  "rolls",
    "kathi":       "rolls",
    "wrap":        "rolls",
    "wraps":       "rolls",
    "pasta":       "italian",
    "continental": "italian",
    "lasagna":     "italian",
    "lasagne":     "italian",
    "risotto":     "italian",
    "calories":    "healthy",
    "macros":      "protein",
    "clean eating":"healthy",
    "low carb":    "healthy",
    "diet":        "healthy",
    "vegan":       "healthy",
    "doughnuts":   "dessert",
    "donut":       "dessert",
    "donuts":      "dessert",
    "doughnut":    "dessert",
    "cupcake":     "bakery",
    "cupcakes":    "bakery",
    "macaron":     "patisserie",
    "macarons":    "patisserie",
    "cake":        "bakery",
    "cakes":       "bakery",
    "pastry":      "patisserie",
    "pastries":    "patisserie",
    "tiramisu":    "dessert",
    "cheesecake":  "dessert",
    "brownie":     "bakery",
    "brownies":    "bakery",
    "chocolate":   "dessert",
    "kulfi":       "ice cream",
    "falooda":     "ice cream",
    "waffle":      "dessert",
    "waffles":     "dessert",
    "sushi":       "japanese",
    "ramen":       "japanese",
    "izakaya":     "japanese",
    "dim sum":     "asian",
    "momos":       "asian",
    "dumplings":   "asian",
    "thai":        "asian",
    "korean":      "asian",
    "pan asian":   "asian",
}


def enrichment_or_clause(intent: str) -> dict | None:
    """Return a Mongo $or clause that covers all four evidence fields for a
    given category intent string, or None when no entry exists.

    The clause can be used directly in build_base_filter's $and list. It
    covers:
      1. cuisines (always present, Google-sourced)
      2. attributes.serves_as (LLM enrichment intent tag)
      3. attributes.derived.categories (rules-derived)
      4. name (keyword regex, conservative)

    This generalizes the UK14-class fix (1411bfe9) to every category intent
    in the query-understanding parser.
    """
    if not intent:
        return None
    intent_lower = intent.lower().strip()

    # Direct table lookup
    if intent_lower in _TABLE:
        return _TABLE[intent_lower]

    # Alias resolution
    canonical = _ALIASES.get(intent_lower)
    if canonical is None and intent_lower in _ALIASES:
        # Explicit None alias → caller still gets None (no filter injection)
        return None
    if canonical and canonical in _TABLE:
        return _TABLE[canonical]

    return None


# Strong category keywords that, when present in the RAW query, should pin the
# retrieval clause even if the LLM parse missed the cuisine token. Fixes the
# parse-variance bug where "seafood" @ Versova sometimes returned Pan-Asian
# (the seafood token wasn't extracted → no clause → generic high-rated pool).
# Ordered: first match wins (longer/more-specific keywords first).
_RAW_KEYWORD_INTENTS: list[tuple[str, str]] = [
    (r"\bgujarati\b", "gujarati"),
    (r"\bkathiyawadi\b|\bkathiawadi\b", "gujarati"),
    (r"\bthali\b", "thali"),
    (r"\bseafood\b|\bsea\s*food\b|\bfish\s*thali\b|\bkoliwada\b|\bmalvani\b|\bmangalorean\b", "seafood"),
    (r"\bsushi\b|\bramen\b", "japanese"),
    (r"\bbiryani\b|\bbiriyani\b", "biryani"),
    (r"\bpasta\b|\blasagn", "italian"),
    # Mumbai: a chai tapri / "kuch chai-snacks" is a cafe, not a full restaurant.
    (r"\btapri\b|\bchai\b|\bcutting\b|\bchai[\s-]?snacks?\b", "cafe"),
    # Bare "non-veg" with no cuisine → bias to places that serve meat (else a
    # veg-heavy area returns a dessert cafe for "non-veg dinner").
    (r"\bnon[\s-]?veg\b|\bnonveg\b", "nonveg"),
    # Community / regional cuisines the parser tags as a specialty (no cuisine
    # token) — pin retrieval so they don't relax to a wrong cuisine.
    (r"\budupi\b|\budipi\b|\bmangalorean\b|\bchettinad\b|\bandhra\b|\bkerala\b|\bmalabar\b|\bsouth\s*indian\b", "south_indian"),
    (r"\bgujju\b|\bgujarati\b|\bundhiyu\b|\bdhokla\b|\bfafda\b|\bkhaman\b|\bthepla\b|\bfarsan\b|\bkathiyawadi\b|\brajasthani\b|\bmarwari\b|\bswaminarayan\b", "gujarati"),
]
import re as _re_rk
_RAW_KEYWORD_COMPILED = [(_re_rk.compile(p, _re_rk.I), k) for p, k in _RAW_KEYWORD_INTENTS]


def clause_from_raw(raw: str | None) -> dict | None:
    """Deterministic retrieval clause from strong keywords in the raw query —
    a safety net for when the LLM parse drops the cuisine token. Returns the
    same $or clause shape as enrichment_or_clause, or None."""
    if not raw:
        return None
    for rx, key in _RAW_KEYWORD_COMPILED:
        if rx.search(raw):
            clause = _TABLE.get(key)
            if clause is not None:
                return clause
    return None
