"""Geo nearest-first retrieval from a coordinate anchor. Hard constraints +
(when the diner named a cuisine/dish) a category match pushed INTO the geo query,
so $geoNear returns the nearest MATCHING places — not the nearest of anything,
which in dense areas excludes a slightly-farther relevant spot before the gate.
NEVER an area-string filter."""
import re
from src.services.finder.engine.types import Candidate


def _category_clause(intent) -> dict | None:
    """Category-aware retrieval. Two kinds of signal, OR'd for RECALL:
      - grounded `categories` (broad catalog buckets) matched on `cuisines`;
      - literal `dish_terms` ('pav bhaji') matched on `attributes.signature_dishes`
        (the enrichment that names a place's known dishes) + `name`.
    The dish clause is what RETRIEVES the actual specialists — they often sit under a
    plain 'Restaurant' cuisine, so a cuisine-only filter would exclude them before the
    gate ever sees them. Ranking then prioritises the real dish match (rank._dish_score).
    None for pure-vibe / pure-discovery (the rank gate handles those)."""
    cats = [c for c in (intent.categories or []) if c]
    dishes = [d for d in (getattr(intent, "dish_terms", None) or []) if d]
    ors = []
    if cats:
        ors.append({"cuisines": {"$regex": "|".join(re.escape(c) for c in cats), "$options": "i"}})
    if dishes:
        drx = "|".join(re.escape(d) for d in dishes)
        ors.append({"attributes.signature_dishes": {"$regex": drx, "$options": "i"}})
        ors.append({"name": {"$regex": drx, "$options": "i"}})
        ors.append({"cuisines": {"$regex": drx, "$options": "i"}})   # cuisine-style terms (korean/seafood)
    if not ors:
        return None
    return ors[0] if len(ors) == 1 else {"$or": ors}


# An explicit MEAT craving must not surface a pure-veg house. Meat words in the ask.
# NOTE: no 'tikka'/'tandoori' — paneer/soya tikka and tandoori roti are veg.
_MEAT_RE = re.compile(
    r"mutton|chicken|murgh?|\bfish\b|prawn|shrimp|crab|kekda|kebab|kabab|keema|qeema|\bbeef\b|"
    r"\blamb\b|gosht|seafood|\bmeat\b|non.?veg|\bnonveg\b|tangri|seekh|nalli|\bpaya\b|bheja",
    re.IGNORECASE)
# Explicit veg-ONLY venue markers (a cuisine the diner can trust is meat-free):
_VEG_ONLY_RE = re.compile(
    r"vegetarian|pure ?veg|\bveg\b|shakahari|jain|sattvic|satvik|udupi|swaminarayan",
    re.IGNORECASE)


def _nonveg_intent(intent) -> bool:
    terms = " ".join([str(t) for t in
                      (intent.categories or []) + (getattr(intent, "dish_terms", None) or [])])
    return bool(_MEAT_RE.search(terms))


def _is_veg_cuisine(c: str) -> bool:
    """A genuinely-vegetarian cuisine tag — guards the 'Non Vegetarian Restaurant' substring
    trap (it contains 'vegetarian' but is the opposite)."""
    return bool(_VEG_ONLY_RE.search(c)) and not _NONVEG_CUISINE_RE.search(c)


def _veg_only(doc) -> bool:
    """A place a meat craving should skip: either an explicit veg cuisine tag, OR its known
    signature dishes are ALL vegetarian (catches dosa/thali houses that Google tags only by
    region, e.g. 'South Indian restaurant', with no veg flag). Empty/unknown -> not veg-only."""
    cuisines = [c for c in (doc.get("cuisines") or []) if isinstance(c, str) and c.strip()]
    if any(_NONVEG_CUISINE_RE.search(c) for c in cuisines):
        return False
    if any(_is_veg_cuisine(c) for c in cuisines):
        return True
    sig = [s for s in ((doc.get("attributes") or {}).get("signature_dishes") or []) if str(s).strip()]
    return bool(sig) and not _MEAT_RE.search(" ".join(str(s) for s in sig))


# Veg derivation from cuisines — the `dietary` field is empty (0/33k docs), so a
# veg/jain/vegan ask is honoured by EXCLUDING clearly meat-centric places (their
# every cuisine is non-veg) while keeping veg + mixed (a 'North Indian, Seafood' place
# has veg options). Not jain-strict — the data can't support that.
_VEG_WORDS = {"veg", "vegetarian", "pure_veg", "veg_only", "jain", "vegan", "sattvic"}
_NONVEG_CUISINE_RE = re.compile(
    r"seafood|kebab|kabab|mughlai|non.?veg|\bmeat\b|steak|barbecue|\bbbq\b|fish|"
    r"chicken|mutton|tandoori chicken|afghani|nihari|grill house", re.IGNORECASE)


# A few clearly-vegetarian dish markers — a place listing one of these has veg food a
# veg diner can actually eat, so it stays even if it also serves meat.
_VEG_DISH_RE = re.compile(
    r"paneer|\bdal\b|dosa|idli|\bvada\b|sabzi|\bbhaji\b|aloo|gobi|bhindi|chole|rajma|"
    r"sambar|uttapam|poha|\bmisal\b|khichdi|thali|\bveg\b|jain|chaat|samosa|kachori|falafel|hummus",
    re.IGNORECASE)


def _diet_blocks(doc, dietary) -> bool:
    """True if a veg/jain/vegan diner should NOT be shown this place. Blocked when EITHER
    every cuisine is meat-centric, OR the place's known dishes are meat with no veg dish to
    fall back on (catches a wings/fried-chicken joint Google tags only 'Fast food restaurant').
    A place with a veg cuisine tag, or any clearly-veg dish (paneer/dal/dosa…), stays."""
    if not any((d or "").lower() in _VEG_WORDS for d in (dietary or [])):
        return False
    cuisines = [c for c in (doc.get("cuisines") or []) if isinstance(c, str) and c.strip()]
    if any(_is_veg_cuisine(c) for c in cuisines):
        return False                                   # explicit veg house -> definitely keep
    if cuisines:
        has_nonveg = any(_NONVEG_CUISINE_RE.search(c) for c in cuisines)
        has_other = any(not _NONVEG_CUISINE_RE.search(c) for c in cuisines)
        if has_nonveg and not has_other:               # every cuisine is meat-centric
            return True
    sig = " ".join(str(s) for s in ((doc.get("attributes") or {}).get("signature_dishes") or []))
    if sig and _MEAT_RE.search(sig) and not _VEG_DISH_RE.search(sig):
        return True                                    # dishes are meat, nothing veg to eat
    return False


def _hard_filter(intent) -> dict:
    f = {}
    ands = []
    # NOTE: dietary is NOT a Mongo filter — the `dietary` field is empty in the
    # catalog; veg is derived from cuisines in _diet_blocks (applied in retrieve()).
    if intent.budget_max_inr:
        ands.append({"$or": [{"perHeadInr": {"$lte": int(intent.budget_max_inr * 1.2)}},
                             {"perHeadInr": None}]})
    # NOTE: open_now/open_after are not a Mongo filter either — applied in retrieve()
    # via sources.google.openHours (drops known-closed at the real clock time).
    if ands:
        f["$and"] = ands
    return f


async def retrieve(db, anchor, intent, radius_km) -> list[Candidate]:
    query = _hard_filter(intent)
    cat = _category_clause(intent)
    if cat:
        # AND the category match into the geo query so $geoNear returns the nearest
        # MATCHING places (the dense-area fix — the 200-cap on nearest-anything
        # otherwise excludes a relevant spot 1-2km out behind 200 closer non-matches).
        if "$and" in query:
            query["$and"].append(cat)
        else:
            query = {**query, **cat}
    pipeline = [
        {"$geoNear": {
            "near": {"type": "Point", "coordinates": [anchor.lng, anchor.lat]},
            "distanceField": "_dist_m",
            "maxDistance": float(radius_km) * 1000.0,
            "spherical": True,
            "query": query,
        }},
        {"$limit": 300},   # fetch margin; the food filter below drops non-eateries
    ]
    # Food-only backstop: the catalog is Google-scraped and includes gift shops,
    # salons, gyms, banquet halls, tiffin services, etc. A doc is an eatery only if
    # it clears the maintained name/venue/service guards AND at least one of its
    # cuisines is a recognized FOOD category (a positive check — a non-food blocklist
    # alone leaks 'Gift shop' and friends). Empty-cuisine docs are kept (unknown).
    try:
        from src.services.finder.orchestrator import _is_food_doc
    except Exception:  # noqa: BLE001 — never block retrieval on the import
        _is_food_doc = lambda _d: True
    # Hours filter: drop places KNOWN closed at the relevant TIME using
    # sources.google.openHours (72% coverage). The time is the diner's PLANNED time
    # when they're planning ahead ('tomorrow evening'), else 'now' for an open-now ask.
    # Keep known-open AND unknown-hours (28%) — the voice flags the unverifiable ones.
    open_filter = bool(intent.open_now or intent.open_after or intent.plan_day or intent.plan_time)
    if open_filter:
        from src.services.finder.engine.open_hours import is_open_at, now_ist, planned_dt
        when = planned_dt(intent.plan_day, intent.plan_time) or now_ist()
    diet = intent.dietary or []
    meat = _nonveg_intent(intent)                    # asked for mutton/chicken/fish/non-veg
    out = []
    async for d in db.finderrestaurants.aggregate(pipeline):
        if not _is_food_doc(d) or not _is_eatery(d):
            continue
        if diet and _diet_blocks(d, diet):           # veg diner: drop pure-meat places
            continue
        if meat and _veg_only(d):                     # meat craving: drop pure-veg houses
            continue
        if open_filter:
            oh = ((d.get("sources") or {}).get("google") or {}).get("openHours") or {}
            if is_open_at(oh, when) is False:     # known-closed -> drop; None/True kept
                continue
        out.append(Candidate(doc=d, distance_km=round((d.get("_dist_m") or 0.0) / 1000.0, 3)))
        if len(out) >= 200:
            break
    return out


# Food-business vocabulary — the positive definition of "a place you eat/drink at".
# Universal food-domain terms (not geography, not a cuisine-preference map): used
# only to separate eateries from non-food Google listings.
_FOOD_CUISINE_RE = re.compile(
    r"restaurant|cafe|café|coffee|\bbar\b|\bpub\b|brewery|brewpub|tavern|lounge|"
    r"bakery|bakeshop|patisserie|pastr|\bcake|confection|chocolat|\bcandy|sweet|mithai|dessert|donut|"
    r"\bdeli\b|delicatessen|diner|bistro|eatery|canteen|\bmess\b|dhaba|\bfood\b|kitchen|"
    r"grill|barbe?cue|\bbbq\b|steak|pizz|burger|sandwich|\bwrap|\broll|shawarma|"
    r"creamery|ice ?cream|gelato|yogurt|juice|smoothie|shake|falooda|"
    r"\btea\b|chai|snack|takeaway|takeout|biryani|kebab|tandoor|thali|chaat|"
    r"seafood|sushi|noodle|ramen|buffet|breakfast|brunch|bhojan|paratha|misal|vada|dosa|"
    r"meal|catering",                                       # generic food-service words
    re.IGNORECASE,
)


def _is_eatery(doc: dict) -> bool:
    """True if the doc is a place to eat/drink: at least one cuisine is a recognized
    food category. Empty/missing cuisines -> True (unknown; let ranking decide)."""
    cuisines = [c for c in (doc.get("cuisines") or []) if isinstance(c, str) and c.strip()]
    if not cuisines:
        return True
    return any(_FOOD_CUISINE_RE.search(c) for c in cuisines)
