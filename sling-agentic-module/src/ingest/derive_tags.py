"""Cost-free rules derivation of dish / dietary / category tags from data we
already have (reviews + Google about-panel + name + cuisines). Pure functions —
no DB, no LLM, no network. Output goes under attributes.derived.* and NEVER
overwrites the v7 LLM enrichment (see scripts/derive_tags.py)."""
import re
from collections import Counter

DERIVED_VERSION = 3   # v3: + ice-cream/pizza/biryani/juice/home-food categories (query-token aligned)


# Complaint words that, when found NEAR a dish mention, mean the mention is a
# complaint, not praise — counting it would promote the dish people warn about.
_NEG_NEAR_DISH = re.compile(
    r"worst|bad|avoid|stale|soggy|bland|disappoint\w*|awful|terrible|horrible|"
    r"pathetic|tasteless|undercooked|overcooked|not (good|great|fresh|worth)|"
    r"too (oily|sweet|salty|spicy)|cold and|gave me|food poisoning", re.I)
_NEG_WINDOW = 70   # chars on each side of the dish mention to scan


def _positive_mention(text_lower: str, dish: str) -> bool:
    """True when at least one occurrence of `dish` is NOT inside a complaint
    window. A review praising 2 dishes and panning 1 still counts the 2."""
    start = 0
    while True:
        i = text_lower.find(dish, start)
        if i == -1:
            return False
        window = text_lower[max(0, i - _NEG_WINDOW): i + len(dish) + _NEG_WINDOW]
        if not _NEG_NEAR_DISH.search(window):
            return True
        start = i + len(dish)


def derive_dishes(reviews: list[dict], dish_vocab, min_mentions: int = 2) -> dict:
    """Count how many reviews mention each dish (case-insensitive substring),
    skipping mentions inside a complaint window (don't promote the dish people
    warn about). must_try_dish = the single most-mentioned dish;
    signature_dishes = dishes mentioned in >= min_mentions reviews
    (most-mentioned first). Substring match is fine here — the vocab is
    curated, mostly-distinctive dish names."""
    vocab = [d.lower() for d in dish_vocab if d]
    counts: Counter = Counter()
    reviews_with_a_dish = 0
    for r in (reviews or []):
        text = (r.get("text") or "").lower()
        if not text:
            continue
        named = {d for d in vocab if d in text and _positive_mention(text, d)}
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


# Category tags. The tag STRINGS match the query category-intent cuisine tokens
# (query_understanding.CATEGORY_INTENTS), so retrieval's
# `attributes.derived.categories: {$in: cuisine_tokens}` matches.
#
# IDENTITY categories define WHAT A PLACE IS — matched on NAME + CUISINES only.
# Using review text here is a precision trap: a restaurant whose review merely
# mentions "had pizza for dessert" must NOT become a pizza result.
_IDENTITY_CATEGORY_SIGNALS = [
    ("ice cream", re.compile(r"ice ?cream|\bgelato\b|\bkulfi\b|\bfalooda\b|froyo|frozen yogurt|\bsundae\b|\bscoop\b", re.I)),
    ("pizza",     re.compile(r"\bpizza\b|pizzeria|napolitana|neapolitan", re.I)),
    ("biryani",   re.compile(r"\bbiryani\b|\bbiriyani\b|\bbiryani center\b", re.I)),
    ("juice",     re.compile(r"\bjuice\b|smoothie|cold coco|juice (bar|center|centre|corner)", re.I)),
    ("home food", re.compile(r"\btiffin\b|ghar ka khana|home[- ]?style|home ?made food|\bmess\b|home kitchen", re.I)),
    ("bakery",    re.compile(r"bakery|patisserie|\bcake\b|cake shop|confection|\bbakers?\b|donut|croissant", re.I)),
    ("cafe",      re.compile(r"\bcafe\b|\bcafé\b|coffee|roaster", re.I)),
]
# SERVES categories — a place can be KNOWN FOR these without being exclusively
# them, so review text is fair signal ("great chaat", "best seafood here").
_SERVES_CATEGORY_SIGNALS = [
    ("chaat",       re.compile(r"\bchaat\b|pani puri|sev puri|bhel|dahi puri|ragda|golgappa", re.I)),
    ("street_food", re.compile(r"street food|pani puri|sev puri|vada ?pav|pav bhaji|\bmisal\b|frankie|roll center|khau galli", re.I)),
    ("seafood",     re.compile(r"seafood|fish curry|prawns|koliwada|malvani|mangalorean|gomantak|\bsurmai\b|\bbombil\b", re.I)),
    ("dessert",     re.compile(r"\bdessert|\bmithai\b|\bsweets?\b|\bwaffle\b|\bpancake|\bsundae\b|gelato|kulfi|falooda", re.I)),
    ("bbq",         re.compile(r"barbecue|\bbbq\b|grill house|\bsigri\b", re.I)),
]


def derive_categories(doc: dict) -> list[str]:
    """Category tags. Identity categories (ice cream / pizza / biryani / cafe /
    bakery / ...) match NAME + CUISINES only; serves categories (chaat / seafood
    / dessert / ...) also match review text. Returns [] when none fire."""
    g = (doc.get("sources") or {}).get("google") or {}
    name = doc.get("name") or ""
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or []))
    identity = f"{name} {cuis}"
    reviews = " ".join((r.get("text") or "") for r in (g.get("reviews") or []))
    full = f"{identity} {reviews}"
    out = [tag for tag, rx in _IDENTITY_CATEGORY_SIGNALS if rx.search(identity)]
    out += [tag for tag, rx in _SERVES_CATEGORY_SIGNALS if rx.search(full)]
    return out


# ── Vibe / audience / occasion / negative-signal mining ─────────────────────
# Same CLOSED vocabularies the LLM enrichment uses (enrich_vibe.py), so these
# slot into the identical ranking-facing fields. Each entry: (tag, regex,
# min_reviews) — min 2 for mood-ish words (noise control), 1 for distinctive
# literals (karaoke, cockroach) that don't appear by accident.
_AMBIENCE_SIGNALS = [
    ("cozy",      re.compile(r"\bcozy\b|\bcosy\b|\bintimate\b|warm (ambien|atmosphere|vibe)", re.I), 2),
    ("romantic",  re.compile(r"\bromantic\b|candle ?l(it|ight)|date (spot|place|night)", re.I), 2),
    ("lively",    re.compile(r"\blively\b|\bbuzzing\b|\benergetic\b|\bhappening\b|\bvibrant\b|great energy", re.I), 2),
    ("aesthetic", re.compile(r"\baesthetic\b|insta(gram)?[- ]?(worthy|mable)|beautiful (decor|interiors?)|pretty interiors?", re.I), 2),
    ("chill",     re.compile(r"\bchill\b|laid[- ]?back|\brelaxed (vibe|atmosphere|place)", re.I), 2),
    ("classy",    re.compile(r"\bclassy\b|\belegant\b|\bupscale\b|\bsophisticated\b|fine[- ]dining feel|\bplush\b", re.I), 2),
    ("fun",       re.compile(r"so much fun|fun (place|vibe|spot)|\bpeppy\b", re.I), 2),
    ("quiet",     re.compile(r"\bquiet\b|\bpeaceful\b|\bserene\b|\bcalm (place|spot|ambien)", re.I), 2),
]
_MOOD_SIGNALS = [
    ("comfort_food",       re.compile(r"comfort food|soul food|ghar (ka|jaisa) khana|home[- ]?style|homely", re.I), 2),
    ("celebratory",        re.compile(r"celebrat\w+|birthday|anniversary|party (place|spot)", re.I), 2),
    ("casual_hang",        re.compile(r"hang ?out|catch ?up|\badda\b|casual (place|spot|meal)", re.I), 2),
    ("work_friendly",      re.compile(r"laptop|wi-?fi|work[- ]friendly|good for (work|meetings)", re.I), 1),
    ("quiet_conversation", re.compile(r"(quiet|peaceful|calm).{0,40}(conversation|talk)|conversation.{0,40}(easy|possible)", re.I), 1),
]
_ACTIVITY_SIGNALS = [
    ("karaoke_night",    re.compile(r"karaoke", re.I), 1),
    ("live_music",       re.compile(r"live (music|band|singer)", re.I), 1),
    ("sports_screening", re.compile(r"(match|cricket|football|game) screening|big screen|live match", re.I), 1),
    ("quiz_night",       re.compile(r"quiz night", re.I), 1),
    ("open_mic",         re.compile(r"open mic", re.I), 1),
    ("comedy_night",     re.compile(r"comedy night|stand[- ]?up comedy", re.I), 1),
    ("dj_night",         re.compile(r"\bdj\b", re.I), 1),
    ("ladies_night",     re.compile(r"ladies night", re.I), 1),
    ("themed_night",     re.compile(r"themed? night", re.I), 1),
]
_AUDIENCE_SIGNALS = [
    ("families",            re.compile(r"\bfamily\b|\bfamilies\b|with (my )?(kids|parents)", re.I), 2),
    ("couples",             re.compile(r"\bcouples?\b|\bdate\b", re.I), 2),
    ("students",            re.compile(r"\bstudents?\b|\bcollege\b|pocket[- ]friendly for students", re.I), 2),
    ("young_professionals", re.compile(r"young (crowd|professionals)|corporate crowd|work crowd", re.I), 2),
    ("large_groups",        re.compile(r"(big|large) groups?|group of \d{2}|huge group", re.I), 1),
    ("after_office_crowd",  re.compile(r"after (office|work)|office (party|outing|crowd)", re.I), 1),
    ("tourists",            re.compile(r"\btourists?\b", re.I), 2),
]
_OCCASION_SIGNALS = [
    ("family_with_elders",      re.compile(r"\belders\b|grand ?parents|with (my )?parents", re.I), 2),
    ("anniversary_couple",      re.compile(r"anniversary", re.I), 1),
    ("first_date",              re.compile(r"first date", re.I), 1),
    ("kids_birthday",           re.compile(r"(kid|child|son|daughter)'?s? birthday", re.I), 1),
    ("office_lunch",            re.compile(r"(office|team) lunch", re.I), 1),
    ("casual_friends_catchup",  re.compile(r"catch ?up with friends|friends catch ?up|hangout with friends", re.I), 1),
    ("sunday_brunch_family",    re.compile(r"sunday brunch", re.I), 1),
    ("cricket_match_screening", re.compile(r"(cricket|ipl|world cup).{0,30}(screen|watch)|match screening", re.I), 1),
    ("post_clubbing",           re.compile(r"post[- ]?(clubbing|party)|after ?party food", re.I), 1),
    ("bachelor_bachelorette",   re.compile(r"bachelor(ette)?", re.I), 1),
    ("late_night_solo",         re.compile(r"late night.{0,30}(solo|alone)", re.I), 1),
]
_NEGATIVE_SIGNALS_RX = [
    ("slow_service",            re.compile(r"slow service|service (is|was) slow|waited (for )?\d+|took forever|service.{0,20}pathetic", re.I), 2),
    ("rude_staff",              re.compile(r"\brude\b|staff.{0,20}(arrogant|unfriendly)", re.I), 2),
    ("no_parking",              re.compile(r"no parking|parking (is|was) (a )?(problem|nightmare|issue)|struggle.{0,20}parking", re.I), 1),
    ("too_loud_for_conversation", re.compile(r"too loud|can'?t hear|very noisy|music (is|was) too loud", re.I), 2),
    ("crowded_weekends",        re.compile(r"crowded|long (queue|wait)|waiting time|packed on weekends|full on weekends", re.I), 2),
    ("expensive_for_quality",   re.compile(r"overpriced|not worth the (price|money)|expensive for what|too costly", re.I), 2),
    ("hygiene_concerns",        re.compile(r"unhygienic|\bdirty\b|cockroach|\bhair in\b|food poisoning|stomach (upset|ache)|\bstale\b", re.I), 1),
    ("inconsistent_quality",    re.compile(r"inconsistent|hit or miss|quality (has )?(dropped|gone down)", re.I), 2),
]


def _mine(review_texts: list[str], signals) -> list[str]:
    """Tags whose regex fires in >= min_reviews distinct reviews."""
    out = []
    for tag, rx, min_reviews in signals:
        hits = sum(1 for t in review_texts if rx.search(t))
        if hits >= min_reviews:
            out.append(tag)
    return out


def derive_vibe(doc: dict) -> dict:
    """$0 vibe/audience/occasion/negative mining from review text + about-panel —
    the same ranking-facing fields the LLM enrichment writes (closed vocabs),
    derived by high-precision phrase matching. Recall is lower than the LLM
    (a place can be romantic without anyone typing 'romantic'); precision is
    comparable. Pure function."""
    g = (doc.get("sources") or {}).get("google") or {}
    texts = [(r.get("text") or "") for r in (g.get("reviews") or []) if r.get("text")]
    about = (g.get("attributes") or {})
    joined = " ".join(texts)

    ambience = _mine(texts, _AMBIENCE_SIGNALS)
    activities = _mine(texts, _ACTIVITY_SIGNALS)
    audience = _mine(texts, _AUDIENCE_SIGNALS)
    negatives = _mine(texts, _NEGATIVE_SIGNALS_RX)

    # Structural booleans — review phrases + Google about-panel corroboration.
    live_music = "live_music" in activities or bool(about.get("live_music"))
    dj = "dj_night" in activities
    bar = bool(re.search(r"\bbar\b|cocktails?|drinks menu|\bmocktails?\b", joined, re.I)) \
        or bool(about.get("bar") or about.get("serves_cocktails"))
    outdoor = bool(re.search(r"outdoor|terrace|rooftop|al ?fresco|open[- ]air", joined, re.I)) \
        or bool(about.get("outdoor_seating"))
    group_friendly = "large_groups" in audience or "after_office_crowd" in audience

    # noise_level: explicit quiet evidence wins unless lively evidence dominates.
    if "quiet" in ambience and "lively" not in ambience:
        noise = "quiet"
    elif "lively" in ambience or dj or live_music or "too_loud_for_conversation" in negatives:
        noise = "lively"
    else:
        noise = "moderate"

    return {
        "ambience": ambience,
        "good_for_mood": _mine(texts, _MOOD_SIGNALS),
        "activities": activities,
        "audience": audience,
        "indian_occasions": _mine(texts, _OCCASION_SIGNALS),
        "negative_signals": negatives,
        "dj": dj,
        "live_music": live_music,
        "bar": bar,
        "outdoor": outdoor,
        "group_friendly": group_friendly,
        "noise_level": noise,
    }


from src.services.finder.query_understanding import DISH_DICTIONARY


def derive_tags(doc: dict, dish_vocab=None) -> dict:
    """Bundle all derivations for one doc. `version` is stamped; `at` is filled
    by the batch runner (pure here → set to None so the function stays
    deterministic/clock-free)."""
    vocab = dish_vocab if dish_vocab is not None else DISH_DICTIONARY
    g = (doc.get("sources") or {}).get("google") or {}
    out = derive_dishes(g.get("reviews") or [], vocab)
    out.update(derive_dietary(doc))
    out.update(derive_vibe(doc))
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
