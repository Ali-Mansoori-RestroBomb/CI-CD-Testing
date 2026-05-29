"""Claude Haiku raw query → structured Pydantic query object.

On any Claude failure, falls back to a deterministic rule-based parser
so /finder/recommend never hard-fails on LLM outage.

v2 (2026-05-28): adds signature_dish_tokens / activity_tokens /
audience_tokens / specialty_cuisine_token, derived first from a fast
rules-based dictionary pass and then augmented (not overridden) by
Claude. strict_mode flips True when any of those four are non-empty —
the scorer / confidence floor then refuse to return weak picks.
"""
import json
import logging
import os
import re
from typing import Optional

import anthropic

from src.models.finder import StructuredQuery

log = logging.getLogger("finder.query_understanding")
MODEL = "claude-haiku-4-5-20251001"

_SYS = """You extract structured search intent from a diner's natural-language query.
The user may write in English, Hindi, or Hinglish (code-mixed). Always normalise to English in your output.

Return STRICT JSON only, this exact shape:
{
  "mood": ["cozy" | "lively" | "aesthetic" | "chill" | "romantic" | "classy" | "fun" | "quiet"],
  "cuisine": ["Asian" | "Italian" | "Indian" | ...],
  "budget_band": "value" | "mid" | "premium",
  "occasion": "date" | "friends" | "family" | "solo" | "drinks" | "celebration" | null,
  "area": "string area name or null",
  "dietary": ["veg" | "non-veg" | "jain" | "vegan"],
  "language": "en" | "hi" | "hi-en",
  "signature_dish_tokens": ["dal makhani", "sooya chaap", ...],
  "activity_tokens": ["karaoke_night" | "live_music" | "sports_screening" | "quiz_night" | "open_mic" | "comedy_night" | "dj_night" | "ladies_night" | "themed_night"],
  "audience_tokens": ["young_professionals" | "families" | "couples" | "students" | "expats" | "large_groups" | "after_office_crowd" | "networking_crowd" | "tourists"],
  "specialty_cuisine_token": "malvani" | "mughlai" | "bohri" | "iranian-cafe" | "parsi" | "mangalorean" | "goan" | "awadhi" | "chettinad" | "south-indian" | "punjabi-dhaba" | null
}

Heuristics:
- "under 500" / "cheap" => value; "under 1500" / "decent" => mid; "fine dine" / "premium" => premium.
- Default budget_band = "mid" if unspecified.
- Hinglish "khaana" or "dosto ke saath" => language "hi-en".
- signature_dish_tokens: extract concrete dish names ONLY when the user explicitly mentions one (e.g. "best dal makhani", "biryani spots", "sooya chaap"). Lowercase. Empty if no dish is named.
- activity_tokens: use the closed vocabulary above. "karaoke" -> "karaoke_night". "live music" / "band" -> "live_music". "sports" / "match" / "ipl" / "screening" -> "sports_screening". "quiz" -> "quiz_night". "open mic" -> "open_mic". "comedy" / "stand up" -> "comedy_night". "dj" / "night club" / "clubbing" -> "dj_night". "ladies night" -> "ladies_night". Empty list if none mentioned. DO NOT INVENT.
- audience_tokens: closed vocab. "networking" -> "networking_crowd". "after office" / "after work" -> "after_office_crowd". "family" / "with kids" / "with parents" -> "families". "students" / "college" -> "students". "couple" / "date" -> "couples". "expat" / "international" -> "expats". "group of N" / "bachelor party" / "gang" -> "large_groups". DO NOT INVENT.
- specialty_cuisine_token: only when the user explicitly names a granular cuisine (e.g. "malvani food", "mughlai khaana", "iranian cafe"). Null otherwise. Do NOT collapse generic "indian" to a specialty."""


# ── Rules-based dictionaries (deterministic, fast, no API cost) ──────────────

# Common Indian dishes — lowercase. Multi-word matched as substring.
DISH_DICTIONARY = [
    # North-Indian classics
    "dal makhani", "butter chicken", "paneer makhani", "paneer butter masala",
    "paneer tikka", "paneer bhurji", "shahi paneer", "malai kofta", "kadai paneer",
    "chicken tikka", "tandoori chicken", "chicken makhani", "chicken curry",
    "chicken kebab", "seekh kebab", "galouti kebab", "kakori kebab", "shami kebab",
    "tunday kebab", "raan", "gosht", "mutton curry", "mutton korma", "rogan josh",
    "korma", "biryani", "chicken biryani", "mutton biryani", "veg biryani", "dum biryani",
    "naan", "garlic naan", "kulcha", "amritsari kulcha", "paratha", "aloo paratha",
    "stuffed paratha", "tandoori roti", "rumali roti",
    # Mughlai & rolls
    "sooya chaap", "soya chaap", "chaap", "afghani chicken", "afghani malai",
    "kathi roll", "frankie", "veg frankie",
    # South Indian
    "masala dosa", "dosa", "idli", "vada", "uttapam", "appam", "pongal",
    "rasam", "sambar", "filter coffee", "podi idli",
    # Coastal / regional
    "bombil", "bombil fry", "surmai", "pomfret tikka", "prawn koliwada", "prawns sukha",
    "fish curry", "fish thali", "solkadhi", "kombdi vade",
    # Street / Maharashtrian
    "vada pav", "misal pav", "pav bhaji", "bhel puri", "sev puri", "pani puri",
    "dahi puri", "ragda pattice", "kala khatta",
    # Pizza / Italian / pan-Asian classics that come up in queries
    "pizza", "margherita", "pasta", "lasagna", "ramen", "sushi", "dim sum",
    "momos", "thukpa", "pho",
    # Parsi / Iranian
    "berry pulao", "salli boti", "dhansak", "akuri", "bun maska", "irani chai",
    "kheema pav",
    # Sweets / breakfast
    "kulfi", "phirni", "rabri", "rasmalai", "gulab jamun", "jalebi",
    "shrikhand", "thali", "veg thali", "non-veg thali",
    # Continental misc
    "burger", "sandwich", "fries", "wings",
]

# Activity verbs / nouns → closed vocab tag
ACTIVITY_RULES = [
    (r"\bkaraoke\b", "karaoke_night"),
    (r"\blive\s+music\b|\blive\s+band\b|\blive\s+performance\b|\blive\s+act\b|\bband\s+night\b", "live_music"),
    (r"\bsports?\b|\bipl\b|\bmatch\s+(screening|night)?\b|\bworld\s+cup\b|\bscreening\b", "sports_screening"),
    (r"\bquiz\s+night\b|\bquiz\b", "quiz_night"),
    (r"\bopen\s+mic\b", "open_mic"),
    (r"\bcomedy\b|\bstand[- ]?up\b", "comedy_night"),
    (r"\bdj\b|\bnight\s*club\b|\bclubbing\b|\bclub\s+night\b|\brave\b", "dj_night"),
    (r"\bladies['’]?\s+night\b", "ladies_night"),
    (r"\btheme(d)?\s+night\b|\bcostume\s+night\b", "themed_night"),
]

# Audience hints → closed vocab tag
AUDIENCE_RULES = [
    (r"\bnetworking\b", "networking_crowd"),
    (r"\bafter[- ]?office\b|\bafter[- ]?work\b|\bcorporate\s+crowd\b", "after_office_crowd"),
    (r"\bfamilies?\b|\bwith\s+kids?\b|\bwith\s+parents?\b|\bkid[- ]friendly\b", "families"),
    (r"\bstudents?\b|\bcollege\s+crowd\b|\bcollege\s+kids\b", "students"),
    (r"\bcouples?\b|\bdate\s+night\b|\bromantic\s+dinner\b", "couples"),
    (r"\bexpat\b|\binternational\s+crowd\b", "expats"),
    (r"\bgroup\s+of\s+\d+\b|\bbachelor\s+party\b|\bhen\s+party\b|\bgang\b|\blarge\s+group\b", "large_groups"),
    (r"\byoung\s+(professionals|crowd)\b|\bgen[- ]?z\b|\bmillennial\b", "young_professionals"),
    (r"\btourists?\b", "tourists"),
]

# ── v3 (2026-05-28) — Layer 1 hard-constraint extractors ────────────────

# Budget: catch "1000 rupees", "Rs 800", "₹500", "under 1k", "below 1500/-"
# We require some budget-y context (preposition or suffix) OR a currency marker,
# otherwise random integers like "1am" or "for 6" would falsely register.
# "k" suffix gets its own narrow pattern so we accept "1k" / "1.5k" / "2k" but
# don't pollute the others with a 1-digit match.
BUDGET_K_PATTERN = re.compile(
    r"\b(?:under|below|less\s+than|max|upto|up\s+to|approx|around|about|~)?\s*"
    r"(?:rs\.?|inr|rupees?|₹)?\s*(\d{1,3})\s*k\b",
    re.IGNORECASE,
)
BUDGET_CONTEXT_PATTERN = re.compile(
    r"\b(?:under|below|less\s+than|max|upto|up\s+to|approx|around|about|~)\s*"
    r"(?:rs\.?|inr|rupees?|₹)?\s*(\d{2,5})\b",
    re.IGNORECASE,
)
BUDGET_CURRENCY_PATTERN = re.compile(
    r"(?:rs\.?|inr|₹)\s*(\d{2,5})\b",
    re.IGNORECASE,
)
BUDGET_SUFFIX_PATTERN = re.compile(
    r"\b(\d{2,5})\s*(?:rs|rupees?|inr|/-)\b",
    re.IGNORECASE,
)


def _rules_budget(s: str) -> int | None:
    """Extract a budget cap in INR from the query. Returns None if no
    confident budget mention is found.

    Heuristic: number must appear next to a budget keyword or currency
    marker to avoid false positives on things like "1am hunger" or
    "table for 6". 'k' suffix multiplies by 1000 (e.g. "1k" → 1000)."""
    s_low = s.lower()

    # Try the "k" multiplier first — it's the only path where a 1-digit number
    # is allowed.
    mk = BUDGET_K_PATTERN.search(s_low)
    if mk:
        n = int(mk.group(1)) * 1000
        if 50 <= n <= 50000:
            return n

    for pat in (BUDGET_CONTEXT_PATTERN, BUDGET_CURRENCY_PATTERN, BUDGET_SUFFIX_PATTERN):
        m = pat.search(s_low)
        if m:
            n = int(m.group(1))
            # Sanity bounds — drop nonsense
            if 50 <= n <= 50000:
                return n
    return None


# Seating: closed vocab matching enrichment.seating_type values
SEATING_KEYWORDS = {
    # multi-word first (matched as substring) so single-word patterns can't shadow
    "ac seating": "indoor",
    "open air": "outdoor",
    "al fresco": "al_fresco",
    "sea facing": "sea_facing",
    "sea view": "sea_facing",
    "seafront": "sea_facing",
    "rooftop": "rooftop",
    "terrace": "rooftop",
    "indoor": "indoor",
    "indoors": "indoor",
    "outdoor": "outdoor",
    "outdoors": "outdoor",
    "garden": "garden",
}


def _rules_seating(s: str) -> list[str]:
    s_low = s.lower()
    out: list[str] = []
    for kw, tag in SEATING_KEYWORDS.items():
        if kw in s_low and tag not in out:
            out.append(tag)
    return out


# Group size — "for 6 people", "table for 4", "party of 8", plus the v3.1
# additions: "4 friends", "4 of us", "we are 4", "X people", "X guys",
# "X girls" — common natural-language phrasings real users send.
GROUP_SIZE_PATTERN = re.compile(
    r"\b(?:for|group\s+of|party\s+of|family\s+of|bachelor\s+for|table\s+for)\s+(\d+)\b",
    re.IGNORECASE,
)
GROUP_SIZE_FRIENDS_PATTERN = re.compile(
    # "4 friends", "4 of us", "4 of my friends", "4 people", "4 guys",
    # "4 girls", "4 colleagues". The leading digit must be a small number to
    # avoid swallowing year/budget mentions.
    r"\b(\d{1,2})\s+(?:friends?|of\s+us|of\s+my\s+friends?|people|guys?|girls?|gals?|colleagues?|cousins?|mates?)\b",
    re.IGNORECASE,
)
GROUP_SIZE_WE_ARE_PATTERN = re.compile(
    # "we are 4", "we're 4", "there are 4 of us"
    r"\b(?:we\s+(?:are|'re)|there\s+are)\s+(\d{1,2})(?:\s+of\s+us)?\b",
    re.IGNORECASE,
)


def _rules_group_size(s: str) -> int | None:
    for pat in (GROUP_SIZE_PATTERN, GROUP_SIZE_FRIENDS_PATTERN, GROUP_SIZE_WE_ARE_PATTERN):
        m = pat.search(s)
        if m:
            n = int(m.group(1))
            if 1 <= n <= 50:
                return n
    return None


# v3.1 — Bar / pub / drinks detection. Anything in this list means the user
# wants a venue with `attributes.bar = True` — applied as a hard Mongo filter.
# Kept conservative: "drinks" alone is ambiguous (could mean soft drinks),
# so we require a stronger signal: pub/bar/lounge/cocktails/beer/etc.
BAR_REQUIRED_PATTERN = re.compile(
    r"\b(?:pub|bar|lounge|sports\s+bar|cocktail|cocktails|drinks\s+(?:and|with)|"
    r"happy\s+hour|beer|wine|whisky|whiskey|scotch|cocktails?\s+menu|"
    r"speakeasy|micro\s*brewery|brewpub|gastropub|booze)\b",
    re.IGNORECASE,
)


def _rules_bar_required(s: str) -> bool:
    return bool(BAR_REQUIRED_PATTERN.search(s))


# Dietary strict — closed vocab matching enrichment.dietary_nuance
DIETARY_KEYWORDS = [
    # Multi-word first so they win the dispatch order
    ("no onion no garlic", "no_onion_garlic"),
    ("no onion garlic", "no_onion_garlic"),
    ("pure veg", "pure_veg"),
    ("vegetarian only", "pure_veg"),
    ("eggless desserts", "eggless_desserts"),
    ("eggless", "eggless_desserts"),
    ("jain", "jain_available"),
    ("halal", "halal_certified"),
    ("sattvic", "sattvic"),
    ("satvik", "sattvic"),
    ("noog", "no_onion_garlic"),
    ("vegan", "vegan_options"),
    # v3.1 (2026-05-29) — non-veg signal. Users who say "non veg" want meat
    # options available; "veg" alone is too ambiguous (could mean "I'm OK
    # with veg" or "must be veg") so we don't tag it here — pure_veg already
    # covers the strict case.
    ("non vegetarian", "has_meat_options"),
    ("non-vegetarian", "has_meat_options"),
    ("non veg", "has_meat_options"),
    ("non-veg", "has_meat_options"),
    ("meat options", "has_meat_options"),
    ("with meat", "has_meat_options"),
]


def _rules_dietary_strict(s: str) -> list[str]:
    s_low = s.lower()
    out: list[str] = []
    for kw, tag in DIETARY_KEYWORDS:
        if kw in s_low and tag not in out:
            out.append(tag)
    return out


# Indian-occasion regex/keyword map — closed vocab matching enrichment.indian_occasions
INDIAN_OCCASION_RULES = [
    # family_with_elders
    (r"\bfamily\s+with\s+parents?\b|\bwith\s+(?:my\s+)?parents?\b|\btook\s+parents?\b|"
     r"\bfamily\s+dinner\b|\bdinner\s+with\s+family\b|\bwith\s+elders?\b|\bfamily\s+lunch\b",
     "family_with_elders"),
    # office_lunch
    (r"\boffice\s+lunch\b|\bteam\s+lunch\b|\bcorporate\s+lunch\b|\bclient\s+lunch\b|\bwork\s+lunch\b",
     "office_lunch"),
    # first_date
    (r"\bfirst\s+date\b|\bearly\s+date\b", "first_date"),
    # anniversary_couple
    (r"\banniversary\b|\bcouples?\s+anniversary\b|\bwedding\s+anniversary\b", "anniversary_couple"),
    # kids_birthday
    (r"\bkids?['’]?\s+birthday\b|\bchild(?:ren)?['’]?s?\s+birthday\b|\bsons?['’]?\s+birthday\b|"
     r"\bdaughters?['’]?\s+birthday\b|\bbirthday\s+party\s+for\s+kid",
     "kids_birthday"),
    # late_night_solo
    (r"\blate\s+night\b|\b1\s*am\b|\b2\s*am\b|\bmidnight\b|\bafter\s+midnight\b", "late_night_solo"),
    # cricket_match_screening
    (r"\bcricket\b|\bmatch\s+screening\b|\bipl\b|\bworld\s+cup\b|\bwatch\s+(?:the\s+)?match\b",
     "cricket_match_screening"),
    # brother_sister_hangout
    (r"\bbrother\s+sister\b|\bsibling\s+hangout\b|\brakhi\b", "brother_sister_hangout"),
    # bachelor_bachelorette
    (r"\bbachelor\s+party\b|\bbachelorette\b|\bhen\s+party\b|\bstag\s+night\b", "bachelor_bachelorette"),
    # pre_wedding_family_meet
    (r"\bpre[- ]?wedding\b|\bfamily\s+meet\b|\bsangeet\b|\bmehendi\s+lunch\b", "pre_wedding_family_meet"),
    # post_clubbing
    (r"\bpost[- ]?clubbing\b|\bafter\s+(?:the\s+)?club\b|\bafter[- ]?party\b", "post_clubbing"),
    # casual_friends_catchup
    (r"\bfriends?\s+catch[- ]?up\b|\bcasual\s+catch[- ]?up\b|\bhang\s+out\s+with\s+friends\b",
     "casual_friends_catchup"),
    # sunday_brunch_family
    (r"\bsunday\s+brunch\b|\bfamily\s+brunch\b|\bbrunch\s+(?:with\s+)?family\b", "sunday_brunch_family"),
    # ladies_lunch_only
    (r"\bladies\s+lunch\b|\bgirls?['’]?\s+lunch\b|\bgirl\s+gang\s+lunch\b|\bkitty\s+party\b",
     "ladies_lunch_only"),
]


def _rules_indian_occasion(s: str) -> str | None:
    s_low = s.lower()
    for pattern, tag in INDIAN_OCCASION_RULES:
        if re.search(pattern, s_low):
            return tag
    return None


# Must-be-open-now
MUST_BE_OPEN_NOW_PATTERN = re.compile(
    r"\b(right\s+now|tonight|currently|open\s+now|late\s+night|"
    r"1\s*am|2\s*am|midnight)\b",
    re.IGNORECASE,
)


def _rules_must_be_open_now(s: str) -> bool:
    return bool(MUST_BE_OPEN_NOW_PATTERN.search(s))


# Specialty cuisine tokens
SPECIALTY_RULES = [
    (r"\bmalvani\b", "malvani"),
    (r"\bmughlai\b|\bmughal\b", "mughlai"),
    (r"\bbohri\b|\bdawoodi\b", "bohri"),
    (r"\birani(an)?\s+cafe\b|\birani\b", "iranian-cafe"),
    (r"\bparsi\b|\bparsee\b", "parsi"),
    (r"\bmangalorean\b", "mangalorean"),
    (r"\bgoan\b", "goan"),
    (r"\bawadhi\b|\blucknowi\b", "awadhi"),
    (r"\bchettinad\b", "chettinad"),
    (r"\bsouth[- ]?indian\b", "south-indian"),
    (r"\bpunjabi\s+dhaba\b|\bdhaba\b", "punjabi-dhaba"),
    (r"\bbengali\b|\bcalcutta\b", "bengali"),
    (r"\bhyderabadi\b", "hyderabadi"),
    (r"\brajasthani\b|\bmarwari\b", "rajasthani"),
    (r"\bgujarati\b", "gujarati"),
    (r"\bkashmiri\b|\bwazwan\b", "kashmiri"),
    (r"\bsindhi\b", "sindhi"),
]


def _rules_dish_tokens(s: str) -> list[str]:
    s = s.lower()
    hits: list[str] = []
    for dish in DISH_DICTIONARY:
        # Use word-boundary-ish matching for short tokens; substring for multi-word
        if " " in dish:
            if dish in s:
                hits.append(dish)
        else:
            if re.search(rf"\b{re.escape(dish)}\b", s):
                hits.append(dish)
    # De-dup while preserving order
    out: list[str] = []
    seen = set()
    for h in hits:
        # Normalise "soya chaap" to "sooya chaap" (Wave 1 enrichment uses both spellings;
        # we keep both forms in the dictionary and let the scorer's set-intersection
        # tolerate variance — no normalisation needed).
        if h not in seen:
            out.append(h)
            seen.add(h)
    return out


def _rules_apply(rules: list[tuple[str, str]], s: str) -> list[str]:
    s = s.lower()
    out: list[str] = []
    for pattern, tag in rules:
        if re.search(pattern, s):
            if tag not in out:
                out.append(tag)
    return out


def _rules_specialty(s: str) -> Optional[str]:
    s = s.lower()
    for pattern, tag in SPECIALTY_RULES:
        if re.search(pattern, s):
            return tag
    return None


def _merge_lists(a: list[str], b: list[str]) -> list[str]:
    """Union while preserving order — rules first, then Claude additions."""
    out = list(a)
    seen = set(out)
    for x in b or []:
        if x and x not in seen:
            out.append(x)
            seen.add(x)
    return out


def understand(raw: str) -> StructuredQuery:
    # Always run the rules pass first — fast, deterministic, free
    rule_dishes = _rules_dish_tokens(raw)
    rule_activities = _rules_apply(ACTIVITY_RULES, raw)
    rule_audience = _rules_apply(AUDIENCE_RULES, raw)
    rule_specialty = _rules_specialty(raw)
    # v3 — Layer 1 hard constraints. Rules-only, no Claude needed.
    rule_budget = _rules_budget(raw)
    rule_seating = _rules_seating(raw)
    rule_group_size_exact = _rules_group_size(raw)
    rule_dietary_strict = _rules_dietary_strict(raw)
    rule_indian_occasion = _rules_indian_occasion(raw)
    rule_must_be_open_now = _rules_must_be_open_now(raw)
    # v3.1 — bar/pub/drinks detection
    rule_bar_required = _rules_bar_required(raw)

    try:
        api_key = os.environ.get("ANTHROPIC_API_KEY", "")
        client = anthropic.Anthropic(api_key=api_key or "placeholder")
        msg = client.messages.create(
            model=MODEL,
            max_tokens=600,
            system=_SYS,
            messages=[{"role": "user", "content": raw}],
        )
        text = msg.content[0].text.strip()
        if text.startswith("```"):
            text = text.split("```")[1].lstrip("json").strip()
        data = json.loads(text)

        # Merge: rules take precedence (deterministic), Claude augments
        dishes = _merge_lists(rule_dishes, [d.lower() for d in (data.get("signature_dish_tokens") or [])])
        activities = _merge_lists(rule_activities, data.get("activity_tokens") or [])
        audience = _merge_lists(rule_audience, data.get("audience_tokens") or [])
        specialty = rule_specialty or data.get("specialty_cuisine_token") or None

        # Strict mode demands a HARD ask — dish / activity / specialty.
        # Audience alone is a softer signal (a "date night" query is generic
        # vibe, not a hard demand for a venue tagged `couples`). Keeping
        # audience out of strict-mode prevents perfectly-good loose queries
        # from being rejected by the confidence floor.
        # v3: budget/seating/group/dietary/indian_occasion also flip strict
        # — these are explicit hard constraints, not vibes.
        # v3.1: bar_required is also a hard ask — when user says "pub" they
        # mean a venue with attributes.bar=True; never relaxed.
        strict = bool(
            dishes or activities or specialty
            or rule_budget is not None
            or rule_seating
            or rule_group_size_exact is not None
            or rule_dietary_strict
            or rule_indian_occasion
            or rule_bar_required
        )

        return StructuredQuery(
            raw=raw,
            language=data.get("language", "en"),
            mood=data.get("mood", []),
            cuisine=data.get("cuisine", []),
            budget_band=data.get("budget_band", "mid"),
            occasion=data.get("occasion"),
            area=data.get("area"),
            dietary=data.get("dietary", []),
            signature_dish_tokens=dishes,
            activity_tokens=activities,
            audience_tokens=audience,
            specialty_cuisine_token=specialty,
            strict_mode=strict,
            # v3 fields
            budget_max_per_head_inr=rule_budget,
            seating_required=rule_seating,
            group_size_exact=rule_group_size_exact,
            dietary_strict=rule_dietary_strict,
            indian_occasion=rule_indian_occasion,
            must_be_open_now=rule_must_be_open_now,
            # v3.1
            bar_required=rule_bar_required,
        )
    except Exception as e:
        log.warning("claude failed (%s) — falling back to rules", e)
        return _rule_based_parse(
            raw,
            rule_dishes=rule_dishes,
            rule_activities=rule_activities,
            rule_audience=rule_audience,
            rule_specialty=rule_specialty,
            rule_budget=rule_budget,
            rule_seating=rule_seating,
            rule_group_size_exact=rule_group_size_exact,
            rule_dietary_strict=rule_dietary_strict,
            rule_indian_occasion=rule_indian_occasion,
            rule_must_be_open_now=rule_must_be_open_now,
            rule_bar_required=rule_bar_required,
        )


MOOD_WORDS = {
    "cozy": ["cozy", "cosy"],
    "lively": ["lively", "buzzing", "energetic"],
    "aesthetic": ["aesthetic", "pretty", "instagrammable"],
    "chill": ["chill", "relaxed", "laid back"],
    "romantic": ["romantic", "intimate"],
    "classy": ["classy", "fine", "upscale"],
    "fun": ["fun", "happening"],
    "quiet": ["quiet", "silent", "peaceful"],
}
OCCASION_WORDS = {
    "date": ["date", "anniversary"],
    "drinks": ["drink", "drinks", "bar", "cocktail"],
    "friends": ["friends", "dosto", "gang"],
    "family": ["family", "parents", "kids"],
    "solo": ["solo", "alone", "by myself"],
    "celebration": ["celebration", "birthday"],
}
CUISINE_HINTS = [
    "asian", "chinese", "italian", "indian", "mexican", "japanese",
    "thai", "continental", "south indian", "north indian", "pan asian",
]


def _rule_based_parse(
    raw: str,
    rule_dishes: list[str] | None = None,
    rule_activities: list[str] | None = None,
    rule_audience: list[str] | None = None,
    rule_specialty: str | None = None,
    rule_budget: int | None = None,
    rule_seating: list[str] | None = None,
    rule_group_size_exact: int | None = None,
    rule_dietary_strict: list[str] | None = None,
    rule_indian_occasion: str | None = None,
    rule_must_be_open_now: bool | None = None,
    rule_bar_required: bool | None = None,
) -> StructuredQuery:
    s = raw.lower()
    mood = [m for m, words in MOOD_WORDS.items() if any(w in s for w in words)]
    occasion = next(
        (o for o, words in OCCASION_WORDS.items() if any(w in s for w in words)),
        None,
    )
    cuisine = [c.title() for c in CUISINE_HINTS if c in s]

    dietary = []
    if re.search(r"\bveg\b", s) and "non" not in s.split("veg")[0][-5:]:
        dietary.append("veg")
    if "non-veg" in s or "non veg" in s:
        dietary.append("non-veg")
    if "jain" in s:
        dietary.append("jain")

    budget_band = "mid"
    m = re.search(r"under\s*(\d+)", s)
    if m:
        n = int(m.group(1))
        if n <= 500:
            budget_band = "value"
        elif n <= 1500:
            budget_band = "mid"
        else:
            budget_band = "premium"
    elif "cheap" in s or "budget" in s:
        budget_band = "value"
    elif "fine din" in s or "premium" in s or "luxury" in s:
        budget_band = "premium"

    area = None
    m = re.search(r"\bin\s+([a-z][a-z\s]{1,20}?)(?:\s+(?:under|for|with|near|$)|$)", s)
    if m:
        area = m.group(1).strip().title()

    lang = "hi-en" if re.search(r"[a-z]+(naa|hai|toh|ke|saath|chalo|dosto)", s) else "en"

    # If rule lists weren't precomputed (e.g. test calling directly), compute now
    dishes = rule_dishes if rule_dishes is not None else _rules_dish_tokens(raw)
    activities = rule_activities if rule_activities is not None else _rules_apply(ACTIVITY_RULES, raw)
    audience = rule_audience if rule_audience is not None else _rules_apply(AUDIENCE_RULES, raw)
    specialty = rule_specialty if rule_specialty is not None else _rules_specialty(raw)
    budget = rule_budget if rule_budget is not None else _rules_budget(raw)
    seating = rule_seating if rule_seating is not None else _rules_seating(raw)
    group_size_exact = (
        rule_group_size_exact if rule_group_size_exact is not None else _rules_group_size(raw)
    )
    dietary_strict = (
        rule_dietary_strict if rule_dietary_strict is not None else _rules_dietary_strict(raw)
    )
    indian_occasion = (
        rule_indian_occasion if rule_indian_occasion is not None else _rules_indian_occasion(raw)
    )
    must_be_open_now = (
        rule_must_be_open_now if rule_must_be_open_now is not None else _rules_must_be_open_now(raw)
    )
    bar_required = (
        rule_bar_required if rule_bar_required is not None else _rules_bar_required(raw)
    )

    # Audience is a softer signal — see notes in understand() above.
    # v3: budget/seating/group/dietary/indian_occasion also flip strict.
    # v3.1: bar_required is a hard ask too.
    strict = bool(
        dishes or activities or specialty
        or budget is not None
        or seating
        or group_size_exact is not None
        or dietary_strict
        or indian_occasion
        or bar_required
    )

    return StructuredQuery(
        raw=raw,
        language=lang,
        mood=mood,
        cuisine=cuisine,
        budget_band=budget_band,
        occasion=occasion,
        area=area,
        dietary=dietary,
        signature_dish_tokens=dishes,
        activity_tokens=activities,
        audience_tokens=audience,
        specialty_cuisine_token=specialty,
        strict_mode=strict,
        budget_max_per_head_inr=budget,
        seating_required=seating,
        group_size_exact=group_size_exact,
        dietary_strict=dietary_strict,
        indian_occasion=indian_occasion,
        must_be_open_now=must_be_open_now,
        bar_required=bar_required,
    )
