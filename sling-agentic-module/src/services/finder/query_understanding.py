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
from src.services.finder.cost_guard import CostGuard

log = logging.getLogger("finder.query_understanding")
MODEL = "claude-haiku-4-5-20251001"

# Global daily token ceiling — shared across workers via Redis in prod.
# When budget is exhausted, understand() degrades to the deterministic rules
# parser (quality drop, NOT a hard outage). Override via FINDER_DAILY_LLM_TOKENS.
_cost_guard = CostGuard()

# Module-level singleton client. Rebuilding the client (and its connection
# pool) on every request is wasteful under load. timeout + max_retries bound
# the call so a slow/rate-limited Anthropic response can't hang the worker.
_client: anthropic.Anthropic | None = None


# Launch-resilience: max_retries=0 by default. Under a traffic spike Anthropic
# returns 429 with a retry-after; the SDK HONORS it by sleeping (NOT bounded by
# `timeout`), which blocks the to_thread worker and saturates the pool — the
# classic meltdown. With 0 retries a throttle raises immediately and understand()
# falls back to the deterministic rules parser, so the app degrades in QUALITY
# (rules-only) instead of falling over. Override via FINDER_LLM_* if needed.
_LLM_TIMEOUT = float(os.environ.get("FINDER_LLM_TIMEOUT", "8"))
_LLM_MAX_RETRIES = int(os.environ.get("FINDER_LLM_MAX_RETRIES", "0"))

# Cost control for launch. The deterministic rules parser handles most queries
# for free; the Haiku call only AUGMENTS it. Gate the paid call:
#   off      → never call Haiku — pure rules, $0 (stays on any Anthropic tier)
#   fallback → call Haiku only when rules extracted nothing useful (cheap)
#   always   → Haiku augments every query (best quality, full cost)
# Default "always" preserves behaviour; set FINDER_LLM_PARSE=off for a zero-cost
# launch and flip it back later via env (no redeploy).
_LLM_PARSE_MODE = os.environ.get("FINDER_LLM_PARSE", "always").lower()

_grounding: list[str] | None = None


def _grounding_cached() -> list[str]:
    """Build the food-category grounding list once; cache in a module global.
    Best-effort — returns [] if it can't be built (resolver still works)."""
    global _grounding
    if _grounding is None:
        try:
            import asyncio
            from src.services.finder.intent_grounding import food_categories
            from src.services.finder.coverage import _db
            # understand() runs inside asyncio.to_thread (no running loop in this
            # thread), so asyncio.run is safe here.
            _grounding = asyncio.run(food_categories(_db()))
        except Exception:  # noqa: BLE001
            _grounding = []
    return _grounding


def _resolve_intent(raw: str, grounding: list[str]):
    from src.services.finder.intent_resolver import resolve_intent
    return resolve_intent(raw, grounding)


def _get_client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        api_key = os.environ.get("ANTHROPIC_API_KEY", "")
        _client = anthropic.Anthropic(
            api_key=api_key or "placeholder",
            timeout=_LLM_TIMEOUT, max_retries=_LLM_MAX_RETRIES,
        )
    return _client

_SYS = """You extract structured search intent from a diner's natural-language query.
The user may write in English, Hindi, or Hinglish (code-mixed). Always normalise to English in your output.

Return STRICT JSON only, this exact shape:
{
  "mood": ["cozy" | "lively" | "aesthetic" | "chill" | "romantic" | "classy" | "fun" | "quiet"],
  "cuisine": ["Asian" | "Italian" | "Indian" | ...],
  "budget_band": "value" | "mid" | "premium",
  "occasion": "date" | "friends" | "family" | "solo" | "drinks" | "celebration" | null,
  "area": "string area name or null",
  "named_place": "string or null",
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
- named_place: the diner is referencing ONE specific restaurant/venue BY NAME — anywhere in the message, any phrasing: "how is Therapy borivali", "what to order at chadhas", "tell me about Tight House", "is that pasta hub place good", "chadhas?". Put ONLY the venue name here (e.g. "Therapy", "chadhas", "Tight House", "pasta hub") — NOT the area, NOT a question word. Null when the diner names a cuisine/dish/vibe/area instead of a specific place (e.g. "biryani", "cafe in borivali", "cozy date night" → null). Do NOT invent a name the diner didn't write.
- signature_dish_tokens: extract ANY specific food, drink, dessert, or edible item the diner names — dishes AND drinks AND standalone items, not just main courses. Examples: "dal makhani", "biryani", "sooya chaap", "juice", "fresh juice", "cold coffee", "shake", "lassi", "smoothie", "waffle", "ice cream", "shawarma", "momos", "sandwich", "pizza", "donut", "falooda". ALWAYS capture it even when the rest of the query is just "near me", "near <area>", or vague — "juice near me" → ["juice"], "cold coffee in bandra" → ["cold coffee"]. Lowercase. Empty ONLY when no food/drink/item is named at all.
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
    # ── v3.2 (2026-05-29) — comprehensive Indian dish expansion ─────────────
    # Indo-Chinese (massive in India)
    "manchurian", "gobi manchurian", "chicken manchurian", "paneer manchurian",
    "hakka noodles", "schezwan noodles", "schezwan rice", "triple schezwan",
    "crispy chilli chicken", "crispy chilli paneer", "chilli chicken", "chilli paneer",
    "american chopsuey", "chowmein", "fried rice", "spring rolls",
    "pan fried noodles", "chinese bhel", "soyabean chilly", "soya chilly",
    "veg manchurian", "drums of heaven", "garlic chicken", "garlic noodles",
    # South Indian extended
    "mysore masala", "mysore masala dosa", "ghee roast", "ghee roast dosa",
    "set dosa", "paper dosa", "ravva dosa", "rava dosa", "neer dosa", "podi dosa",
    "uttappam", "medu vada", "sambar vada", "rasam vada", "curd rice",
    "lemon rice", "tamarind rice", "puliyodarai", "bisi bele bath",
    "kerala parotta", "malabar parotta", "appam stew", "ishtu",
    "puttu kadala", "puttu", "kothu parotta", "chicken chettinad",
    "hyderabadi biryani", "lucknowi biryani", "kolhapuri biryani",
    # Maharashtrian extended
    "misal", "sabudana khichdi", "sabudana vada", "modak", "ukadiche modak",
    "puran poli", "kothimbir wadi", "bharli vangi", "thalipeeth",
    "jhunka bhakri", "kanda poha", "poha", "tawa pulao", "anda burji",
    # Punjabi / North Indian extended
    "chole bhature", "chole kulche", "rajma chawal", "rajma", "kadhi chawal",
    "makke ki roti", "sarson da saag", "amritsari fish", "amritsari macchi",
    "tandoori paneer", "paneer pasanda", "navratan korma", "lal maas",
    "dal tadka", "dal fry", "dum aloo", "kashmiri dum aloo",
    # Street food extended
    "samosa", "kachori", "raj kachori", "dahi vada", "papdi chaat",
    "dahi puri", "ragda pattice", "chakli", "khakra", "khichu",
    "kanji vada", "moong dal chilla", "besan chilla",
    # Mughlai extended
    "nihari", "paya", "pasanda", "shahi tukda", "sheer kurma",
    "haleem", "kheema", "chicken haleem", "mutton haleem",
    # Bohri specific
    "bohri thali", "kheema samosa", "dabba gosht", "mawa cake", "malido",
    # Goan / Coastal extended
    "vindaloo", "sorpotel", "recheado", "fish recheado", "prawn balchao",
    "xacuti", "cafreal", "mango fish curry", "konkani fish curry",
    "konkani thali", "kolhapuri chicken", "kolhapuri mutton",
    # Bengali
    "macher jhol", "ilish", "ilish bhapa", "kosha mangsho", "prawn malai curry",
    "chingri malai", "luchi alur dum", "luchi", "sandesh", "rasgulla",
    "mishti doi", "bhapa sandesh", "rasmalai",
    # Gujarati / Marwari
    "dhokla", "khaman", "khaman dhokla", "fafda", "fafda jalebi", "khandvi",
    "undhiyu", "thepla", "theplas", "gujarati kadhi", "kadhi",
    "handvo", "muthia", "patra", "kaju katli", "mohanthal",
    # Kashmiri
    "rogan josh", "yakhni pulao", "gushtaba", "kahwa", "shab deg",
    "kashmiri rogan", "kashmiri lamb",
    # Sindhi
    "sindhi kadhi", "sindhi biryani", "papad pani",
    # Drinks (chai/lassi/sherbet)
    "masala chai", "cutting chai", "kadak chai", "irani chai", "butter chai",
    "tandoori chai", "elaichi chai", "ginger chai", "adrak chai",
    "lassi", "sweet lassi", "salted lassi", "mango lassi", "rose lassi",
    "thandai", "rose thandai", "bhang thandai",
    "kokum sherbet", "nimbu pani", "jaljeera", "aam panna", "aam ras",
    "chaas", "buttermilk", "rose milk", "falooda", "kulfi falooda",
    # Mocktails / juices commonly searched
    "virgin mojito", "kala khatta", "sol kadhi",
    # Indo-Western fusion / modern
    "masala maggi", "cheese maggi", "tandoori pizza", "desi pizza",
    "indian taco", "kathi taco", "bao", "indian bao", "chicken bao",
    # Modern healthy / Gen Z
    "smoothie bowl", "acai bowl", "buddha bowl", "quinoa salad",
    "avocado toast", "poke bowl", "protein bowl",
    # Continental extended
    "garlic bread", "risotto", "carbonara", "tiramisu", "ravioli", "gnocchi",
    "bruschetta", "focaccia", "calzone", "stromboli",
    # Mexican specifics
    "burrito", "quesadilla", "nachos", "enchilada", "fajita", "guacamole",
    # Levantine / Middle Eastern
    "hummus", "falafel", "shawarma", "kebab platter", "pita", "tabbouleh",
    "baba ghanoush",
    # Japanese / Korean / Pan-Asian extended
    "tonkatsu", "katsu curry", "udon", "soba", "tempura", "teriyaki",
    "bibimbap", "kimchi", "korean bbq", "korean fried chicken",
    "pho", "banh mi", "pad thai", "tom yum", "green curry", "red curry",
    "thai basil", "khao soi",
    # Sweets extended
    "ras malai", "gulab jamun", "imarti", "jangiri", "kaju katli",
    "soan papdi", "patishapta", "malpua", "puran poli", "halwa",
    "carrot halwa", "moong dal halwa", "gajar ka halwa", "halwa puri",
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

# Valid Occasion enum (mirror of models.finder.Occasion) + tolerant coercion.
_OCCASIONS = {"date", "friends", "family", "solo", "drinks", "celebration"}
_OCCASION_ALIASES = {
    "networking_crowd": "friends", "after_office_crowd": "friends",
    "business": "friends", "work": "friends", "office": "friends",
    "couples": "date", "romantic": "date", "anniversary": "date",
    "large_groups": "friends", "gang": "friends", "party": "celebration",
    "birthday": "celebration", "kids": "family", "families": "family",
}


def _coerce_occasion(v):
    """Map an LLM occasion value onto the valid enum (or None). Prevents an
    out-of-vocab value from throwing a StructuredQuery validation error."""
    if not v or not isinstance(v, str):
        return None
    v = v.strip().lower()
    if v in _OCCASIONS:
        return v
    return _OCCASION_ALIASES.get(v)


# Valid soft Dietary enum (mirror of models.finder.Dietary). The LLM sometimes
# returns richer values ('halal', 'eggless', 'sattvic') that belong on
# dietary_strict (the rules parser already sets those) and would throw a
# validation error on the soft field — coerce to the enum, dropping the rest.
_DIETARY_SOFT = {"veg", "non-veg", "jain", "vegan"}
_DIETARY_ALIASES = {
    "vegetarian": "veg", "pure veg": "veg", "pure_veg": "veg",
    "non vegetarian": "non-veg", "nonveg": "non-veg", "non_veg": "non-veg",
    "non-vegetarian": "non-veg", "veganism": "vegan",
}


def _coerce_dietary(vals):
    """Keep only valid soft Dietary values (map common synonyms); drop the rest
    (halal/eggless/sattvic live on dietary_strict via the rules parser)."""
    out = []
    for v in (vals or []):
        if not isinstance(v, str):
            continue
        v = v.strip().lower()
        m = v if v in _DIETARY_SOFT else _DIETARY_ALIASES.get(v)
        if m and m not in out:
            out.append(m)
    return out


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
#
# v3.2c — added "with drinks", "for drinks", "have drinks" patterns to
# catch "family dinner with drinks in Andheri" type queries where the
# user obviously wants a venue serving alcohol but the original pattern
# (drinks AND/WITH X) missed it because "with" came BEFORE "drinks".
BAR_REQUIRED_PATTERN = re.compile(
    r"\b(?:pub|bar|lounge|sports\s+bar|cocktail|cocktails|"
    r"(?:with|for|have|having|grab(?:bing)?|order(?:ing)?|order\s+some|saath(?:\s+mein)?)\s+(?:a\s+)?(?:few\s+)?drinks?|"
    r"drinks\s+(?:and|with)|"
    r"happy\s+hour|beer|wine|whisky|whiskey|scotch|cocktails?\s+menu|"
    r"daa?ru|sharab|"
    r"speakeasy|micro\s*brewery|brewpub|gastropub|booze)\b",
    re.IGNORECASE,
)


def _rules_bar_required(s: str) -> bool:
    return bool(BAR_REQUIRED_PATTERN.search(s))


# v3.2 — Hookah / shisha detection. Mumbai's hookah-lounge scene is its
# own segment; users explicitly search for it. We map to bar_required=True
# (hookah venues are almost always bars too) AND set strict_mode so the
# matchmaker prefers bar-style venues over coffee shops.
HOOKAH_PATTERN = re.compile(
    r"\b(?:hookah|sheesha|shisha|huk{1,2}a|flavou?red\s+hookah|hookah\s+lounge|"
    r"sheesha\s+bar)\b",
    re.IGNORECASE,
)


def _rules_hookah(s: str) -> bool:
    return bool(HOOKAH_PATTERN.search(s))


# v3.2 — Time-of-day signal. Maps natural phrasings to a coarse window so
# the orchestrator can later filter on openHours when that data lands.
# For v0 we just surface the parsed signal; openHours filter is v0.1.
TIME_WINDOW_RULES = [
    (r"\bbreakfast\b|\bbf\b|\bearly\s+morning\b|\b7\s*am\b|\b8\s*am\b", "breakfast"),
    (r"\bbrunch\b|\blate\s+breakfast\b|\b11\s*am\b", "brunch"),
    (r"\blunch\b|\bafternoon\b|\b1\s*pm\b|\b2\s*pm\b", "lunch"),
    (r"\btea\s+time\b|\bhigh\s+tea\b|\b4\s*pm\b|\b5\s*pm\b", "tea_time"),
    (r"\bhappy\s+hours?\b", "happy_hour"),
    (r"\bearly\s+dinner\b|\b6\s*pm\b|\b7\s*pm\b", "early_dinner"),
    (r"\bdinner\b|\b8\s*pm\b|\b9\s*pm\b", "dinner"),
    (r"\blate\s+dinner\b|\bafter\s*10\b|\bafter\s*11\b|\b11\s*pm\b", "late_dinner"),
    (r"\bmidnight\b|\bafter\s*midnight\b|\b1\s*am\b|\b2\s*am\b|\b3\s*am\b",
     "midnight_snack"),
]


def _rules_time_window(s: str) -> str | None:
    s_low = s.lower()
    for pattern, tag in TIME_WINDOW_RULES:
        if re.search(pattern, s_low):
            return tag
    return None


# v3.2 — Expanded mood vocabulary. The original 8 words were Gen-X-leaning;
# Gen Z queries use very different language. This list maps real user
# vocabulary to the closed mood set we already use in scoring.
EXTENDED_MOOD_RULES = [
    # ambience expansions
    (r"\bvibey\b|\bgood\s+vibes\b|\bvibe(\s+check)?\b|\bvibing\b", "lively"),
    (r"\baesthetic\b|\binstagrammable\b|\binsta[- ]?worthy\b|\bgram[- ]?worthy\b|\bartsy\b|\bbohemian\b|\bquirky\b", "aesthetic"),
    (r"\bswanky\b|\bswank\b|\bluxe\b|\bluxurious\b|\bupscale\b|\bhigh[- ]?end\b|\bbougie\b|\bboujee\b|\bfancy\b", "classy"),
    (r"\bold[- ]?school\b|\bnostalgic\b|\bvintage\b|\bretro\b|\bclassic\b", "classy"),
    (r"\bhidden\s+gem\b|\bhole[- ]?in[- ]?the[- ]?wall\b|\bunderrated\b|\bunderground\b|\bsecret\s+spot\b", "chill"),
    (r"\brustic\b|\bearthy\b|\bhomely\b|\bcomfort\b|\bmaa\s+ka\s+pyaar\b|\bmom['’]?s\s+cooking\b", "cozy"),
    (r"\bbuzzing\b|\bhappening\b|\btrending\b|\bhot\s+spot\b|\bnew\s+spot\b", "lively"),
    (r"\bedgy\b|\btrendy\b|\bmodern\b|\bcontemporary\b", "aesthetic"),
    (r"\bchill\s*ax\b|\blaid[- ]?back\b|\bmellow\b|\beasy[- ]?going\b", "chill"),
    (r"\bdim\s+lit\b|\bdimly\s+lit\b|\bcandle\s*lit\b|\bcandlelight\b|\bmoody\b|\bintimate\b", "romantic"),
    (r"\bfine\s+din(?:ing)?\b|\bmichelin\b|\bchef['’]?s\s+table\b|\btasting\s+menu\b", "classy"),
]


# v3.2 — Expanded audience rules to catch Gen Z / Indian-specific terms.
EXTENDED_AUDIENCE_RULES = [
    (r"\binfluencer(s)?\b|\bcontent\s+creator(s)?\b|\bvlogger(s)?\b", "young_professionals"),
    (r"\bbollywood\b|\bcelebs?\b|\bstars?\s+spotted\b|\bcelebrity\b", "young_professionals"),
    (r"\bdiplomat\b|\bembassy\b|\bnri\b|\binternational\s+crowd\b", "expats"),
    (r"\bsquad\b|\bcrew\b|\bwhole\s+gang\b|\bbros?\b|\bbros?\s+night\b", "large_groups"),
    (r"\bsiblings?\b|\bcousins?\b|\bclassmates?\b", "casual_friends_catchup_audience"),
    (r"\bsolo\b|\balone\b|\bby\s+myself\b|\bjust\s+me\b", "solo"),
    (r"\bdate\s+night\b|\blovers?\b|\bcouple\s+goals\b", "couples"),
    (r"\bkids?\s+friendly\b|\bplay\s+area\b|\bbaby\s+chair\b|\bfor\s+children\b", "families"),
    (r"\bcollege\s+kids?\b|\bcollege\s+crowd\b|\buniversity\s+crowd\b", "students"),
]


# v3.2 — Expanded Indian-occasion rules
EXTENDED_INDIAN_OCCASION_RULES = [
    (r"\bengagement\b|\broka\b|\bsangeet\b|\bmehendi\b", "pre_wedding_family_meet"),
    (r"\bpromotion\s+(?:party|celebration|treat)?\b|\bbonus\s+(?:party|treat)?\b",
     "casual_friends_catchup"),
    (r"\bfarewell\b|\bsend[- ]?off\b|\bwelcome\s+back\b", "casual_friends_catchup"),
    (r"\breunion\b|\balumni\s+meet\b|\bschool\s+reunion\b", "casual_friends_catchup"),
    (r"\bbirthday\s+(?:dinner|treat|party|bash)\b", "casual_friends_catchup"),
    (r"\bbusiness\s+(?:dinner|meeting|lunch)\b|\bclient\s+meeting\b|\binterview\s+meet\b",
     "office_lunch"),
    (r"\binvestor\s+meeting\b|\bpitch\s+meeting\b", "office_lunch"),
    (r"\bgirls?\s+night\s+out\b|\bgno\b|\bladies?\s+night\b|\bgirl\s+gang\b",
     "ladies_lunch_only"),
    (r"\bboys?\s+night\b|\bbachelor\s+night\b|\bstag\b", "bachelor_bachelorette"),
    (r"\bafter\s+gym\b|\bpost\s+workout\b", "casual_friends_catchup"),
    (r"\bvalentine['’]?s?\b|\bvalentines?\s+day\b", "anniversary_couple"),
]


# v3.2 — Festival-specific signal (advisory for v0; full festival-aware
# ranking is v0.1).
FESTIVAL_RULES = [
    (r"\bdiwali\b|\bdeepavali\b", "diwali"),
    (r"\beid\b|\bramzan\b|\bramadan\b|\biftar\b", "eid_ramzan"),
    (r"\bholi\b", "holi"),
    (r"\bchristmas\b|\bx[- ]?mas\b", "christmas"),
    (r"\bganesh\s+chaturthi\b|\bganpati\b", "ganesh_chaturthi"),
    (r"\bnavratri\b|\bnavaratri\b", "navratri"),
    (r"\bkarwa\s+chauth\b", "karwa_chauth"),
    (r"\bnew\s+year['’]?s?\s+eve\b|\bnye\b", "new_year"),
]


def _rules_festival(s: str) -> str | None:
    s_low = s.lower()
    for pattern, tag in FESTIVAL_RULES:
        if re.search(pattern, s_low):
            return tag
    return None


# P3.1 (2026-06-01) — bidirectional price intent (cheap vs premium).
# DUAL-AXIS RULE: experience/occasion words ('fine dining', 'romantic',
# 'date night') deliberately ABSENT from these regexes — they are handled
# by the mood/occasion/audience rules as experience signals. Price is a
# separate axis. Absent an explicit price word, price_intent stays None so
# the ranking engine shows a spread across price bands.
_PRICE_CHEAP_RE = re.compile(
    r"\b(?:cheap|budget|affordable|inexpensive|pocket[\s-]*friendly|"
    r"value\s+for\s+money|paisa\s+vasool|economical|low[\s-]*cost|"
    r"not\s+(?:too\s+|so\s+|that\s+)?(?:expensive|pricey|fancy|costly)|"
    r"nothing\s+(?:too\s+)?fancy|wallet[\s-]*friendly|won'?t\s+break\s+the\s+bank|"
    r"reasonably\s+priced|mid[\s-]*range)\b",
    re.I,
)
_PRICE_PREMIUM_RE = re.compile(
    r"\b(?:splurge|money\s+no\s+object|luxur(?:y|ious)|high[\s-]*end|"
    r"upscale|premium|expensive|fancy|treat\s+(?:ourselves|myself)|"
    r"5[\s-]*star|posh|lavish)\b",
    re.I,
)


def _rules_price_intent(raw: str, budget_max: Optional[int] = None) -> Optional[str]:
    """Explicit price language wins; else a low numeric ceiling leans cheap.

    NOTE: bare 'fine dining'/'romantic'/'date night' (experience words)
    deliberately do NOT set this — price is a separate axis. Absent a price
    word we return None so the ranking shows a spread.
    """
    if not raw:
        return None
    if _PRICE_CHEAP_RE.search(raw):
        return "cheap"
    if _PRICE_PREMIUM_RE.search(raw):
        return "premium"
    if budget_max is not None and budget_max <= 400:
        return "cheap"
    return None


# Best Value (2026-06-03) — paisa-vasool intent. DISTINCT from plain
# "cheap"/"cheapest" (which is just price-low). "value for money / paisa vasool /
# best value / bang for buck / worth it / good-but-cheap" → value_intent=True,
# driving the later value_fit (most-loved-per-rupee) ranking term. Deterministic
# regex only — no LLM call.
_VALUE_RE = re.compile(
    r"\b(?:value[\s-]*for[\s-]*money|paisa[\s-]*vasool|best[\s-]*value|"
    r"bang[\s-]*for[\s-]*(?:the[\s-]*)?buck|worth[\s-]*it|"
    r"good[\s-]*(?:but|and)[\s-]*cheap|cheap[\s-]*(?:but|and)[\s-]*good|"
    r"affordable[\s-]*(?:but|and)[\s-]*good)\b",
    re.IGNORECASE,
)


def _rules_value_intent(s: str) -> bool:
    return bool(_VALUE_RE.search(s or ""))


# user allergen phrasing → the enrichment `allergen_signals` vocab.
_ALLERGEN_SIGNALS = [
    ("nuts",      re.compile(r"\b(nut|nuts|peanut|peanuts|almond|cashew|tree[\s-]*nut)\b", re.I)),
    ("shellfish", re.compile(r"\b(shellfish|shrimp|prawn|prawns|crab|lobster)\b", re.I)),
    ("dairy",     re.compile(r"\b(dairy|lactose|milk[\s-]*allergy)\b", re.I)),
    ("gluten",    re.compile(r"\b(gluten|gluten[\s-]*free|coeliac|celiac|wheat[\s-]*allergy)\b", re.I)),
    ("egg",       re.compile(r"\begg[\s-]*(allerg|free)\w*\b", re.I)),
    ("soy",       re.compile(r"\bsoy[\s-]*(allerg|free)\w*\b", re.I)),
]
_ALLERGEN_CUE = re.compile(
    r"allerg|intoleran|free\b|\bno\b|without|avoid|can'?t (eat|have)|sensitiv", re.I)


def _rules_avoid_allergens(raw: str) -> list[str]:
    """Allergens the diner wants AVOIDED — only when an avoidance/allergy cue is
    present (so 'cashew chicken' isn't read as 'avoid nuts'). De-duped, ordered."""
    s = raw or ""
    if not _ALLERGEN_CUE.search(s):
        return []
    out: list[str] = []
    for tag, rx in _ALLERGEN_SIGNALS:
        if rx.search(s) and tag not in out:
            out.append(tag)
    return out


def _rules_mood_extended(s: str) -> list[str]:
    """Apply v3.2 mood expansions on top of whatever Claude/base parser found.
    Returns a list of mood tokens that map into the existing closed mood vocab
    (cozy/lively/aesthetic/chill/romantic/classy/fun/quiet)."""
    s_low = s.lower()
    out: list[str] = []
    for pattern, tag in EXTENDED_MOOD_RULES:
        if re.search(pattern, s_low) and tag not in out:
            out.append(tag)
    return out


def _rules_audience_extended(s: str) -> list[str]:
    """Same idea — augment audience extractions with Gen Z / Indian terms."""
    s_low = s.lower()
    out: list[str] = []
    # Only emit values that exist in the closed audience vocab — the special
    # 'solo' and 'casual_friends_catchup_audience' tags are markers only
    # (no closed-vocab match), so we drop them at the boundary.
    VALID_AUDIENCE = {
        "young_professionals", "expats", "large_groups", "couples",
        "families", "students", "tourists", "networking_crowd",
        "after_office_crowd",
    }
    for pattern, tag in EXTENDED_AUDIENCE_RULES:
        if re.search(pattern, s_low) and tag in VALID_AUDIENCE and tag not in out:
            out.append(tag)
    return out


def _rules_indian_occasion_extended(s: str) -> str | None:
    """Apply v3.2 extra occasion patterns. Falls through to None when no match."""
    s_low = s.lower()
    for pattern, tag in EXTENDED_INDIAN_OCCASION_RULES:
        if re.search(pattern, s_low):
            return tag
    return None


# Dietary strict — closed vocab matching enrichment.dietary_nuance
DIETARY_KEYWORDS = [
    # Multi-word first so they win the dispatch order
    ("no onion no garlic", "no_onion_garlic"),
    ("no onion garlic", "no_onion_garlic"),
    ("pure veg", "pure_veg"),
    ("pure vegetarian", "pure_veg"),
    ("vegetarian only", "pure_veg"),
    ("only veg", "pure_veg"),
    ("shudh veg", "pure_veg"),
    ("shuddh veg", "pure_veg"),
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
    # v3.2 — more regional Indian specialties commonly mentioned
    (r"\bandhra\b|\bandhra\s+style\b|\btelugu\s+food\b", "andhra"),
    (r"\bkolhapuri\b", "kolhapuri"),
    (r"\bmappila\b|\bmoplah\b|\bkerala\s+muslim\b", "mappila"),
    (r"\banglo[- ]?indian\b", "anglo-indian"),
    (r"\bkonkani\b", "konkani"),
    (r"\bmangalorean\b", "mangalorean"),
    (r"\budupi\b", "south-indian-udupi"),
    (r"\bkarnataka\b|\bkannada\b", "karnataka"),
    (r"\bnepalese\b|\bnewari\b|\bnepali\s+food\b", "nepalese"),
    (r"\bassamese\b|\bnortheast\b|\bnaga\b|\bmanipuri\b", "northeast-indian"),
    (r"\bindo[- ]?chinese\b|\bdesi\s+chinese\b", "indo-chinese"),
    (r"\bmod[- ]?indian\b|\bmodern\s+indian\b|\bprogressive\s+indian\b|\bcontemporary\s+indian\b", "modern-indian"),
    # International expansion
    (r"\bvietnamese\b|\bvietnam\s+food\b", "vietnamese"),
    (r"\blebanese\b|\blebanon\b", "lebanese"),
    (r"\bturkish\b|\bturkey\s+food\b", "turkish"),
    (r"\bafghani\b|\bafghan\s+food\b", "afghani"),
    (r"\bpersian\b|\bpersia\s+food\b", "persian"),
    (r"\bburmese\b|\bmyanmar\b", "burmese"),
    (r"\bfilipino\b", "filipino"),
    (r"\bgerman\b|\bbavarian\b", "german"),
    (r"\bfrench\s+bistro\b|\bfrench\b", "french-bistro"),
    (r"\bspanish\b|\btapas\b", "spanish-tapas"),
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


# ── Relevance Part A: food-descriptor expansion + broad cuisine intent ───────
# A diner who asks for "something cheesy" or "italian food" gives a relevance
# signal that the literal-dish dictionary misses entirely. We expand a small,
# CLOSED set of food adjectives into concrete dishes + broad cuisines, and
# extract broad cuisines directly. These feed q.signature_dish_tokens and the
# new q.cuisine_tokens, which the ranking relevance gate consumes.

# Closed descriptor → {dishes, cuisines} map. Conservative on purpose: only
# adjectives with an unambiguous dish/cuisine lean. Matched as whole words.
_DESCRIPTOR_EXPANSION: dict[str, dict] = {
    "cheesy":  {"dishes": ["pizza", "pasta", "lasagna", "mac and cheese",
                            "cheese maggi", "garlic bread"],
                "cuisines": ["italian", "continental"]},
    "creamy":  {"dishes": ["pasta", "white sauce pasta", "alfredo", "risotto",
                            "korma", "butter chicken"],
                "cuisines": ["italian", "continental"]},
    "crispy":  {"dishes": ["fried chicken", "wings", "fries", "pakora"],
                "cuisines": []},
    "saucy":   {"dishes": ["pasta", "noodles"],
                "cuisines": []},
    # ── Category intents (2026-06-04) — map an intent to the Google cuisine
    # CATEGORY it implies, so the relevance gate + cuisine_match + category_fit
    # surface the right kind of spot. Each cuisine token substring-matches a
    # Google category ("health food" → "Health food restaurant"). CUISINE-ONLY
    # (no dishes): dishes would become signature_dish_tokens → a HARD filter on
    # ENRICHED attributes.signature_dishes, which silently drops every un-enriched
    # category spot (e.g. health-food places in Mira). Google categories are
    # always populated; enrichment is not. These need NO enrichment.
    # (Real gap: "healthy + protein" returned a fine-dining sushi place.)
    "healthy":      {"dishes": [], "cuisines": ["health food", "salad", "healthy"]},
    "protein":      {"dishes": [], "cuisines": ["health food", "salad", "healthy"]},
    "high protein": {"dishes": [], "cuisines": ["health food", "salad", "healthy"]},
    "calories":     {"dishes": [], "cuisines": ["health food", "salad", "healthy"]},
    "macros":       {"dishes": [], "cuisines": ["health food", "salad", "healthy"]},
    "clean eating": {"dishes": [], "cuisines": ["health food", "salad", "healthy"]},
    "low carb":     {"dishes": [], "cuisines": ["health food", "salad", "healthy"]},
    "diet":         {"dishes": [], "cuisines": ["health food", "salad", "healthy"]},
    "salad":        {"dishes": [], "cuisines": ["salad", "health food"]},
    "vegan":        {"dishes": [], "cuisines": ["vegan", "health food"]},
    "seafood":      {"dishes": [], "cuisines": ["seafood"]},
    "fish":         {"dishes": [], "cuisines": ["seafood"]},
    "bbq":          {"dishes": [], "cuisines": ["barbecue", "grill"]},
    "barbecue":     {"dishes": [], "cuisines": ["barbecue", "grill"]},
    "grilled":      {"dishes": [], "cuisines": ["barbecue", "grill"]},
    "bakery":       {"dishes": [], "cuisines": ["bakery", "patisserie"]},
    "patisserie":   {"dishes": [], "cuisines": ["bakery", "patisserie"]},
    "street food":  {"dishes": [], "cuisines": ["street food", "chaat"]},
    "chaat":        {"dishes": [], "cuisines": ["chaat", "street food"]},
    "fast food":    {"dishes": [], "cuisines": ["fast food"]},
    "burger":       {"dishes": [], "cuisines": ["burger", "fast food", "american", "grill", "diner"]},
    "buffet":       {"dishes": [], "cuisines": ["buffet"]},
    "cafe":         {"dishes": [], "cuisines": ["cafe", "coffee"]},
    "coffee":       {"dishes": [], "cuisines": ["cafe", "coffee"]},
    # ── Dish → cuisine fallback (2026-06-08) — a named dish routes to its
    # CUISINE so a relevant place surfaces even when the v7 dish data is thin
    # (must_try_dish is only ~33% of docs; ~9.3k v7 docs have none). CUISINE-ONLY
    # (no dishes) on purpose — adding dishes would set signature_dish_tokens →
    # the HARD attributes.signature_dishes filter that drops un-enriched spots.
    # cuisine_fit (full-token substring vs the always-present Google category)
    # then catches the right kind of place instead of an honest-but-bad no_match.
    "dal makhani":  {"dishes": [], "cuisines": ["north indian"]},
    "rajma":        {"dishes": [], "cuisines": ["north indian"]},
    "chole":        {"dishes": [], "cuisines": ["north indian"]},
    "paneer":       {"dishes": [], "cuisines": ["north indian"]},
    "rogan josh":   {"dishes": [], "cuisines": ["north indian", "mughlai"]},
    "tandoori":     {"dishes": [], "cuisines": ["north indian", "mughlai"]},
    "jalebi":       {"dishes": [], "cuisines": ["north indian", "street food"]},
    "samosa":       {"dishes": [], "cuisines": ["street food", "north indian"]},
    "kachori":      {"dishes": [], "cuisines": ["street food", "north indian"]},
    "pav bhaji":    {"dishes": [], "cuisines": ["street food", "fast food"]},
    "vada pav":     {"dishes": [], "cuisines": ["street food", "fast food"]},
    "misal":        {"dishes": [], "cuisines": ["maharashtrian", "street food"]},
    "poha":         {"dishes": [], "cuisines": ["maharashtrian", "cafe"]},
    "dosa":         {"dishes": [], "cuisines": ["south indian"]},
    "idli":         {"dishes": [], "cuisines": ["south indian"]},
    "appam":        {"dishes": [], "cuisines": ["south indian", "kerala"]},
    "sambar":       {"dishes": [], "cuisines": ["south indian"]},
    "pizza":        {"dishes": [], "cuisines": ["italian", "continental"]},
    "pasta":        {"dishes": [], "cuisines": ["italian", "continental"]},
    "lasagna":      {"dishes": [], "cuisines": ["italian"]},
    "risotto":      {"dishes": [], "cuisines": ["italian"]},
    "ramen":        {"dishes": [], "cuisines": ["japanese", "asian"]},
    "sushi":        {"dishes": [], "cuisines": ["japanese", "asian"]},
    "dim sum":      {"dishes": [], "cuisines": ["chinese", "asian"]},
    "dimsum":       {"dishes": [], "cuisines": ["chinese", "asian"]},
    "momos":        {"dishes": [], "cuisines": ["tibetan", "chinese", "asian"]},
    "noodles":      {"dishes": [], "cuisines": ["chinese", "asian"]},
    "manchurian":   {"dishes": [], "cuisines": ["chinese", "asian"]},
    "schezwan":     {"dishes": [], "cuisines": ["chinese", "asian"]},
    "pho":          {"dishes": [], "cuisines": ["vietnamese", "asian"]},
    "banh mi":      {"dishes": [], "cuisines": ["vietnamese", "asian"]},
    "pad thai":     {"dishes": [], "cuisines": ["thai", "asian"]},
    "nachos":       {"dishes": [], "cuisines": ["mexican"]},
    "tacos":        {"dishes": [], "cuisines": ["mexican"]},
    "quesadilla":   {"dishes": [], "cuisines": ["mexican"]},
    "burrito":      {"dishes": [], "cuisines": ["mexican"]},
    "shawarma":     {"dishes": [], "cuisines": ["lebanese", "middle eastern"]},
    "falafel":      {"dishes": [], "cuisines": ["lebanese", "middle eastern"]},
    "hummus":       {"dishes": [], "cuisines": ["lebanese", "middle eastern", "mediterranean"]},
    "peri peri":    {"dishes": [], "cuisines": ["portuguese", "grill"]},
    "pancake":      {"dishes": [], "cuisines": ["cafe", "american"]},
    "pancakes":     {"dishes": [], "cuisines": ["cafe", "american"]},
    "waffle":       {"dishes": [], "cuisines": ["cafe", "dessert"]},
    "waffles":      {"dishes": [], "cuisines": ["cafe", "dessert"]},
    # ── Dessert / chocolate intent (2026-06-09, Plan 5 Task 4) — these
    # asks carry NO structured food token today, so they fall through to a
    # vague parse and quality alone ranks them (the "jain → chocolate"
    # softness). Map them to the SAME category tokens derive_tags.py emits:
    # `dessert` (dessert|ice cream|kulfi|falooda|mithai|sweets) and `bakery`
    # (bakery|patisserie|cake shop). CUISINE-ONLY (no dishes) like every other
    # category intent, so cuisine_fit substring-matches the always-present
    # Google category instead of the hard signature_dishes filter on
    # un-enriched docs.
    "chocolate":    {"dishes": [], "cuisines": ["dessert", "cafe"]},
    "dessert":      {"dishes": [], "cuisines": ["dessert"]},
    "desserts":     {"dishes": [], "cuisines": ["dessert"]},
    "brownie":      {"dishes": [], "cuisines": ["dessert", "bakery"]},
    "brownies":     {"dishes": [], "cuisines": ["dessert", "bakery"]},
    "cheesecake":   {"dishes": [], "cuisines": ["dessert", "bakery"]},
    "tiramisu":     {"dishes": [], "cuisines": ["dessert", "cafe"]},
    "ice cream":    {"dishes": [], "cuisines": ["dessert", "ice cream"]},
    "gelato":       {"dishes": [], "cuisines": ["dessert", "ice cream"]},
    "kulfi":        {"dishes": [], "cuisines": ["dessert"]},
    "falooda":      {"dishes": [], "cuisines": ["dessert"]},
    "cake":         {"dishes": [], "cuisines": ["bakery", "dessert"]},
    "cakes":        {"dishes": [], "cuisines": ["bakery", "dessert"]},
    "pastry":       {"dishes": [], "cuisines": ["bakery", "patisserie"]},
    "pastries":     {"dishes": [], "cuisines": ["bakery", "patisserie"]},
    "cupcake":      {"dishes": [], "cuisines": ["bakery", "dessert"]},
    "cupcakes":     {"dishes": [], "cuisines": ["bakery", "dessert"]},
    "donut":        {"dishes": [], "cuisines": ["bakery", "dessert"]},
    "donuts":       {"dishes": [], "cuisines": ["bakery", "dessert"]},
    "doughnut":     {"dishes": [], "cuisines": ["bakery", "dessert"]},
    "doughnuts":    {"dishes": [], "cuisines": ["bakery", "dessert"]},
    "macaron":      {"dishes": [], "cuisines": ["bakery", "patisserie"]},
    "macarons":     {"dishes": [], "cuisines": ["bakery", "patisserie"]},
    "sizzler":      {"dishes": [], "cuisines": ["continental"]},
    "biryani":      {"dishes": [], "cuisines": ["biryani", "mughlai"]},
    "kebab":        {"dishes": [], "cuisines": ["mughlai", "north indian"]},
    "thali":        {"dishes": [], "cuisines": ["thali", "north indian", "gujarati"]},
}


def _rules_descriptor_expansion(s: str) -> tuple[list[str], list[str]]:
    """Whole-word, case-insensitive descriptor match → (dishes, cuisines).
    Both lists are lowercased + de-duped (order preserved)."""
    s = s.lower()
    dishes: list[str] = []
    cuisines: list[str] = []
    d_seen: set[str] = set()
    c_seen: set[str] = set()
    for word, exp in _DESCRIPTOR_EXPANSION.items():
        if re.search(rf"\b{re.escape(word)}\b", s):
            for d in exp.get("dishes", []):
                if d not in d_seen:
                    dishes.append(d)
                    d_seen.add(d)
            for c in exp.get("cuisines", []):
                if c not in c_seen:
                    cuisines.append(c)
                    c_seen.add(c)
    return dishes, cuisines


# Closed broad-cuisine vocab. (pattern, canonical). The BROAD layer — distinct
# from specialty_cuisine_token's granular regional tags. Longer / more specific
# patterns ("north indian", "indo-chinese") sit before their generic parents so
# the right canonical wins; extraction collects ALL matches, so e.g. "indian"
# inside "north indian" does NOT independently fire because there's no bare
# "indian" → broad token (we only canonicalise the regional split).
_CUISINE_VOCAB: list[tuple[str, str]] = [
    (r"\bnorth[- ]?indian\b|\bpunjabi\b", "north indian"),
    (r"\bsouth[- ]?indian\b", "south indian"),
    (r"\bindo[- ]?chinese\b|\bdesi\s+chinese\b|\bchinese\b", "chinese"),
    (r"\bitalian\b", "italian"),
    (r"\bthai\b", "thai"),
    (r"\bmexican\b", "mexican"),
    (r"\bjapanese\b", "japanese"),
    (r"\bkorean\b", "korean"),
    (r"\blebanese\b", "lebanese"),
    (r"\bmughlai\b", "mughlai"),
    (r"\bbengali\b", "bengali"),
    (r"\bgujarati\b", "gujarati"),
    (r"\bmaharashtrian\b", "maharashtrian"),
    (r"\bmediterranean\b", "mediterranean"),
    (r"\bcontinental\b", "continental"),
    (r"\bamerican\b", "american"),
    (r"\basian\b|\bpan[- ]?asian\b", "asian"),
]

# Canonical set for normalising the LLM `cuisine` output back into the vocab.
_CUISINE_CANON = {tag for _, tag in _CUISINE_VOCAB}


def _rules_cuisine_tokens(s: str) -> list[str]:
    """Extract broad canonical cuisine tokens present in the query. De-duped,
    lowercased, order preserved. Returns [] for a vague query (no false intent)."""
    s_low = s.lower()
    out: list[str] = []
    seen: set[str] = set()
    for pattern, tag in _CUISINE_VOCAB:
        if re.search(pattern, s_low) and tag not in seen:
            out.append(tag)
            seen.add(tag)
    return out


def _normalize_llm_cuisines(values) -> list[str]:
    """Normalise the LLM `cuisine` output to the broad canonical vocab.
    Drops anything not in the closed set. Lowercased + de-duped."""
    out: list[str] = []
    seen: set[str] = set()
    for v in values or []:
        if not isinstance(v, str):
            continue
        low = v.strip().lower()
        # Map a couple of common synonyms the LLM emits to canonical broad tags.
        if low in ("indo-chinese", "desi chinese"):
            low = "chinese"
        if low == "punjabi":
            low = "north indian"
        if low in _CUISINE_CANON and low not in seen:
            out.append(low)
            seen.add(low)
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


def _understand_impl_rules_only(raw: str) -> StructuredQuery:
    """Run every rules extractor and return the rules-only StructuredQuery.

    Used by understand(no_llm=True) to enforce the no-LLM path per-request
    regardless of FINDER_LLM_PARSE mode, without touching the shared LRU cache.
    Mirrors the _rules_only() inner closure inside _understand_impl.
    """
    rule_dishes = _rules_dish_tokens(raw)
    rule_activities = _rules_apply(ACTIVITY_RULES, raw)
    rule_audience = _rules_apply(AUDIENCE_RULES, raw)
    rule_specialty = _rules_specialty(raw)
    rule_budget = _rules_budget(raw)
    rule_seating = _rules_seating(raw)
    rule_group_size_exact = _rules_group_size(raw)
    rule_dietary_strict = _rules_dietary_strict(raw)
    rule_indian_occasion = _rules_indian_occasion(raw) or _rules_indian_occasion_extended(raw)
    rule_must_be_open_now = _rules_must_be_open_now(raw)
    rule_bar_required = _rules_bar_required(raw)
    if _rules_hookah(raw):
        rule_bar_required = True
    rule_price_intent = _rules_price_intent(raw, rule_budget)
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
        rule_price_intent=rule_price_intent,
    )


from functools import lru_cache


# ── Mumbai Hinglish / Hindi normalisation ───────────────────────────────────
# Mumbai diners type in Hinglish ("sasta bata", "kuch tadakta fadakta dikha",
# "bandra ke aas paas"). Without this the meaningful words are dropped and the
# engine returns the wrong / unchanged result (the refinement "sasta" → cheaper
# never fired). Map the food/price/spice/vibe words to the English the rules +
# scoring already understand; harmless filler/address words ("bacchi", "mujhe",
# "dikha", "kuch") are simply left in place (the parser ignores them).
_HINGLISH_PHRASES = [
    (re.compile(r"\btadakta[\s-]*fadakta\b|\btadka[\s-]*fadka\b|\bchatpata[\s-]*tadka\b"), "spicy"),
    (re.compile(r"\bek[\s-]+dum[\s-]+spicy\b"), "spicy"),
    (re.compile(r"\baas[\s-]*p?paas\b|\baas[\s-]*pass\b|\bke[\s-]+paas\b|\bghar[\s-]+ke[\s-]+paas\b"), "nearby"),
    (re.compile(r"\bpaisa[\s-]*vasool\b|\bpaise[\s-]*vasool\b"), "value for money cheap"),
    (re.compile(r"\bbhook[h]?[\s-]+lag(?:i|gi|a)\b"), "hungry"),
    (re.compile(r"\blate[\s-]+raat\b|\braat[\s-]+ko\b"), "late night"),
]
_HINGLISH_WORDS = {
    "sasta": "cheap", "sasti": "cheap", "sastaa": "cheap", "saste": "cheap",
    "mehenga": "expensive", "mhenga": "expensive", "mahanga": "expensive",
    "mehnga": "expensive", "menga": "expensive", "mehngi": "expensive", "mehnge": "expensive",
    "teekha": "spicy", "tikha": "spicy", "teekhi": "spicy", "chatpata": "spicy",
    "chatpati": "spicy", "masaledar": "spicy", "jhanjhanit": "spicy", "teep": "spicy",
    "meetha": "sweet", "mitha": "sweet", "meethi": "sweet",
    "khana": "food", "khaana": "food",
    "daru": "drinks", "daaru": "drinks", "sharab": "drinks", "theka": "drinks",
    "shaakahari": "veg", "shakahari": "veg",
    "mansahari": "non-veg", "maasahari": "non-veg",
    "nazdeek": "nearby", "najdeek": "nearby",
    "mast": "great", "jhakaas": "great", "jhakkas": "great", "badhiya": "great",
    "zabardast": "great", "bhari": "great", "bhaari": "great",
    "sukoon": "quiet", "shaant": "quiet", "shanti": "quiet", "shaanti": "quiet",
    "gana": "music", "gaana": "music",
}
_HINGLISH_WORD_RE = re.compile(r"\b(" + "|".join(map(re.escape, _HINGLISH_WORDS)) + r")\b")


def _hinglish_normalize(s: str) -> str:
    """Translate Mumbai-Hinglish food/price/spice/vibe words to the English the
    rules + scoring already match. Operates on already-lowercased text."""
    out = s
    for pat, repl in _HINGLISH_PHRASES:
        out = pat.sub(repl, out)
    out = _HINGLISH_WORD_RE.sub(lambda m: _HINGLISH_WORDS[m.group(0)], out)
    return " ".join(out.split())


def _norm_query(raw: str) -> str:
    """Normalise so 'Biryani in Bandra ' and 'biryani in bandra' share a cache
    entry (lowercase + whitespace-collapse), and Hinglish is mapped to the
    English the parser understands (so 'sasta'→cheap drives price_intent)."""
    return _hinglish_normalize(" ".join((raw or "").lower().split()))


@lru_cache(maxsize=8192)
def _understand_cached(norm_raw: str) -> StructuredQuery:
    return _understand_impl(norm_raw)


def understand(raw: str, no_llm: bool = False) -> StructuredQuery:
    """Cached entry point — parsing is a pure function of the normalized query,
    so repeated popular queries ("biryani in bandra") skip the Haiku call. This
    is the single biggest LLM-load reducer under launch traffic; on a warm cache
    a request makes 0 parse calls. Returns a deep copy so callers can't mutate
    the shared cached object.

    When no_llm=True (sent by the PWA when the user declined AI consent via the
    X-Finder-No-LLM: 1 header), the LLM call is skipped unconditionally and the
    rules-only parse is returned. The cache is bypassed on no_llm=True so a
    subsequent LLM-enabled request for the same query still uses the LLM.
    """
    if no_llm:
        # Bypass the cache — return a fresh rules-only parse directly.
        return _apply_value_intent(_understand_impl_rules_only(_norm_query(raw)))
    return _apply_value_intent(_understand_cached(_norm_query(raw)).model_copy(deep=True))


def _apply_value_intent(sq: StructuredQuery) -> StructuredQuery:
    """Set value_intent deterministically from the raw query AFTER whichever
    understand() path (rules or LLM) assembled the StructuredQuery — guarantees
    the flag survives the LLM merge, which never returns it. When value_intent
    fires it leans price_intent='cheap' (value implies a price lean, cooperating
    with _price_fit) unless the user explicitly asked for 'premium'."""
    if _rules_value_intent(sq.raw):
        sq.value_intent = True
        if sq.price_intent is None:
            sq.price_intent = "cheap"
    return sq


def _understand_impl(raw: str) -> StructuredQuery:
    # Always run the rules pass first — fast, deterministic, free
    rule_dishes = _rules_dish_tokens(raw)
    rule_activities = _rules_apply(ACTIVITY_RULES, raw)
    rule_audience = _rules_apply(AUDIENCE_RULES, raw)
    rule_specialty = _rules_specialty(raw)
    # Relevance Part A — descriptor expansion + broad cuisine intent (rules).
    rule_desc_dishes, rule_desc_cuisines = _rules_descriptor_expansion(raw)
    rule_cuisine_tokens = _rules_cuisine_tokens(raw)
    # v3 — Layer 1 hard constraints. Rules-only, no Claude needed.
    rule_budget = _rules_budget(raw)
    rule_seating = _rules_seating(raw)
    rule_group_size_exact = _rules_group_size(raw)
    rule_dietary_strict = _rules_dietary_strict(raw)
    rule_indian_occasion = _rules_indian_occasion(raw)
    rule_must_be_open_now = _rules_must_be_open_now(raw)
    # v3.1 — bar/pub/drinks detection
    rule_bar_required = _rules_bar_required(raw)
    # v3.2 — hookah, time-of-day, festival, extended mood/audience/occasion
    rule_hookah = _rules_hookah(raw)
    rule_time_window = _rules_time_window(raw)
    rule_festival = _rules_festival(raw)
    rule_mood_ext = _rules_mood_extended(raw)
    rule_audience_ext = _rules_audience_extended(raw)
    rule_indian_occasion_ext = _rules_indian_occasion_extended(raw)
    # P3.1 — bidirectional price intent (cheap vs premium). Computed after
    # rule_budget so the low-ceiling heuristic can use the parsed INR cap.
    rule_price_intent = _rules_price_intent(raw, rule_budget)
    # Hookah implies bar venue — Mumbai's hookah lounges all have bars too
    if rule_hookah:
        rule_bar_required = True
    # Use whichever Indian occasion rule fired (base or extended). Base wins
    # if both have a hit because base rules tend to be more specific (e.g.
    # "kids birthday" → kids_birthday vs the extended "birthday → casual").
    rule_indian_occasion = rule_indian_occasion or rule_indian_occasion_ext

    def _rules_only() -> StructuredQuery:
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
            rule_price_intent=rule_price_intent,
        )

    # Cost gate (FINDER_LLM_PARSE). Skip the paid Haiku call when configured.
    if _LLM_PARSE_MODE == "off":
        return _rules_only()
    if _LLM_PARSE_MODE == "fallback":
        import re as _re
        rules_strong = bool(
            rule_dishes or rule_specialty or rule_activities or rule_bar_required
            or rule_indian_occasion or rule_seating or rule_dietary_strict
            or rule_budget is not None
            or _re.search(r"\b(in|near|around|mein|me)\s+[a-z]", raw.lower())
        )
        if rules_strong:
            return _rules_only()

    # Global daily token ceiling (A2: DoS cost-amplification defense).
    # Over budget → degrade to rules, never hard-down.
    if not _cost_guard.allow():
        log.info("cost_guard: daily token budget exhausted — rules-only fallback")
        from src.services.finder.events import emit_miss
        emit_miss("parse_fallback", query=raw, props={"reason": "cost_guard"})
        return _rules_only()

    try:
        data = _resolve_intent(raw, _grounding_cached())
        if data is None:
            return _rules_only()          # resolver failed → deterministic fallback

        # Record token consumption. complete() returns text only (no usage object),
        # so we use a conservative fixed estimate: ~600 output + ~1000 system/user
        # input tokens ≈ 1600 per call. Real usage will be within ±30% of this
        # for typical Mumbai dining queries. TODO: expose usage from complete() for
        # exact accounting when cost sensitivity increases.
        _cost_guard.record(1600)

        # Merge: rules take precedence (deterministic), Claude augments
        dishes = _merge_lists(rule_dishes, [d.lower() for d in (data.get("signature_dish_tokens") or [])])
        # Relevance Part A — fold descriptor-expansion dishes into the dish set.
        dishes = _merge_lists(dishes, rule_desc_dishes)
        # cuisine_tokens — union of rules cuisines + descriptor cuisines + the
        # (normalised) LLM `cuisine` output + raw resolver cuisine values.
        # _normalize_llm_cuisines filters to the 17 broad canonical tags (safe
        # for raw Haiku output). The resolver is grounding-aware so its `cuisine`
        # values come from the real catalog; merge them directly (lowercased)
        # so category names like "health food" pass through unchanged.
        cuisine_tokens = _merge_lists(
            _merge_lists(rule_cuisine_tokens, rule_desc_cuisines),
            _normalize_llm_cuisines(data.get("cuisine")),
        )
        cuisine_tokens = _merge_lists(
            cuisine_tokens,
            [v.strip().lower() for v in (data.get("cuisine") or []) if isinstance(v, str)],
        )
        activities = _merge_lists(rule_activities, data.get("activity_tokens") or [])
        # v3.2 — fold extended audience tokens into the rules-side
        audience = _merge_lists(_merge_lists(rule_audience, rule_audience_ext),
                                data.get("audience_tokens") or [])
        specialty = rule_specialty or data.get("specialty_cuisine_token") or None
        # v3.2 — fold extended mood tokens into whatever Claude returned
        merged_mood = _merge_lists(rule_mood_ext, data.get("mood") or [])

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
            # `... or default` (not `.get(k, default)`): cheap models often
            # return explicit null for empty list/string fields, which would
            # fail validation and dump the whole parse to rules. Coerce here.
            language=data.get("language") or "en",
            mood=merged_mood,
            cuisine=data.get("cuisine") or [],
            budget_band=data.get("budget_band") or "mid",
            # Coerce to the valid Occasion enum — cheap models sometimes return
            # an out-of-vocab value (e.g. 'networking_crowd', a business-dinner
            # 'networking') which would throw a validation error and dump the
            # whole parse to rules. Map the common business/work ones to
            # 'friends', else drop to None.
            occasion=_coerce_occasion(data.get("occasion")),
            # Fall back to deterministic rules area when the model omits it —
            # area is the most important field and cheap models drop it on
            # Hinglish ("borivali mein...", "dadar mein...").
            area=_clean_area(data.get("area")) or _rules_area(raw),
            named_place=(str(data.get("named_place")).strip() or None)
                        if data.get("named_place") else None,
            dietary=_coerce_dietary(data.get("dietary")),
            signature_dish_tokens=dishes,
            activity_tokens=activities,
            audience_tokens=audience,
            specialty_cuisine_token=specialty,
            cuisine_tokens=cuisine_tokens,
            strict_mode=strict,
            # v3 fields
            budget_max_per_head_inr=rule_budget,
            seating_required=rule_seating,
            group_size_exact=rule_group_size_exact,
            dietary_strict=rule_dietary_strict,
            avoid_allergens=_rules_avoid_allergens(raw),
            indian_occasion=rule_indian_occasion,
            must_be_open_now=rule_must_be_open_now,
            # v3.1
            bar_required=rule_bar_required,
            # v3.2b
            festival_token=rule_festival,
            # P3.1
            price_intent=rule_price_intent,
        )
    except Exception as e:
        log.warning("claude failed (%s) — falling back to rules", e)
        from src.services.finder.events import emit_miss
        emit_miss("parse_fallback", query=raw, props={"reason": "llm_error"})
        return _rules_only()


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
    # P3.2 — "romantic", "candlelight", "intimate" added as date-occasion signals.
    # "anniversary" already covered; "date night" covered via bare "date" substring.
    "date": ["date", "anniversary", "romantic", "candlelight", "intimate"],
    "drinks": ["drink", "drinks", "bar", "cocktail"],
    "friends": ["friends", "dosto", "gang"],
    "family": ["family", "parents", "kids"],
    "solo": ["solo", "alone", "by myself"],
    # P3.2 — "special occasion" added as a celebration signal.
    "celebration": ["celebration", "birthday", "special occasion"],
}
CUISINE_HINTS = [
    "asian", "chinese", "italian", "indian", "mexican", "japanese",
    "thai", "continental", "south indian", "north indian", "pan asian",
]


_AREA_PATTERNS = (
    r"\bin\s+([a-z][a-z\s]{1,20}?)(?:\s+(?:under|for|with|near|me(?:in)?|kuch|kahan|$)|$)",
    r"\bnear\s+([a-z][a-z\s]{1,20}?)(?:\s+(?:under|for|with|me(?:in)?|kuch|$)|$)",
    r"\baround\s+([a-z][a-z\s]{1,20}?)(?:\s+(?:under|for|with|me(?:in)?|kuch|$)|$)",
    r"\b([a-z][a-z\s]{2,20}?)\s+m(?:e|ein|ei)\s+(?:kuch|kahan|jaa|jaane|le|chal|mil|biryani|khana|date|cocktails|cricket|hookah|lunch|dinner|breakfast|brunch|family|office|cafe|pub|bar|spot|jagah|acha|achha|famous|best|night|kuch)\b",
    r"\b([a-z][a-z\s]{2,20}?)\s+ke\s+paas\b",
)
_AREA_STOPWORDS = {
    "mood", "feeling", "the", "a", "an", "just", "me", "kuch", "jaa", "khana",
    "chai", "pub", "spot", "acha", "achha", "best", "famous", "yaar", "boss",
    "bhai", "kuchh", "cafe",
}


_NON_AREA = {
    "me", "my", "myself", "near me", "my location", "here", "nearby",
    "current location", "my area", "around me", "close by",
}
# Trailing intent/time phrases that aren't part of an area name.
_AREA_TAIL_RE = re.compile(
    r"\s+(?:open\s+now|right\s+now|open|tonight|now|today|please|asap)\s*$",
    re.IGNORECASE,
)


def _clean_area(a: Optional[str]) -> Optional[str]:
    """Reject 'near me'-style non-areas and strip trailing intent words.
    Fixes e.g. 'coffee shop near me open now' parsing area='me open now'
    (a model OR the rules regex can produce this)."""
    if not a:
        return None
    s = a.strip()
    prev = None
    while prev != s:  # strip repeated tails ("... open now")
        prev = s
        s = _AREA_TAIL_RE.sub("", s).strip()
    low = s.lower()
    if not low or low in _NON_AREA or low.split()[0] in {"me", "my", "myself"}:
        return None
    return s.title()


def _rules_area(raw: str) -> Optional[str]:
    """Deterministic, Hinglish-aware area extraction (in X / X mein / X ke paas
    / near X). Used both by the rules parser AND as a fallback in the LLM path
    so a model that whiffs on the neighbourhood (common on cheap models for
    Hinglish) still gets the area from rules."""
    s = (raw or "").lower()
    for pat in _AREA_PATTERNS:
        m = re.search(pat, s)
        if m:
            cand = m.group(1).strip()
            if cand and cand not in _AREA_STOPWORDS:
                return _clean_area(cand)
    return None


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
    rule_price_intent: Optional[str] = None,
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

    area = _rules_area(raw)

    lang = "hi-en" if re.search(
        r"\b(yaar|boss|bhai|kahan|kaha|mein|milega|khana|khaana|acha|achha|"
        r"kuch|jaa|chaiye|chahiye|le\s+ja|suggest\s+karo|bata|dosto|dost)\b",
        s,
    ) else "en"

    # Relevance Part A — descriptor expansion (cheesy→pizza/pasta + italian) and
    # broad cuisine intent. Merged into the dish tokens + the new cuisine_tokens.
    desc_dishes, desc_cuisines = _rules_descriptor_expansion(raw)
    cuisine_tokens = _merge_lists(_rules_cuisine_tokens(raw), desc_cuisines)

    # If rule lists weren't precomputed (e.g. test calling directly), compute now
    dishes = rule_dishes if rule_dishes is not None else _rules_dish_tokens(raw)
    # Fold descriptor-expansion dishes in alongside the literal-dish hits.
    dishes = _merge_lists(dishes, desc_dishes)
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
    # P3.1 — price intent. When not pre-computed, derive from the already-parsed
    # budget ceiling so we don't reparse the raw string redundantly.
    price_intent = (
        rule_price_intent
        if rule_price_intent is not None
        else _rules_price_intent(raw, budget)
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
        cuisine_tokens=cuisine_tokens,
        strict_mode=strict,
        budget_max_per_head_inr=budget,
        seating_required=seating,
        group_size_exact=group_size_exact,
        dietary_strict=dietary_strict,
        avoid_allergens=_rules_avoid_allergens(raw),
        indian_occasion=indian_occasion,
        must_be_open_now=must_be_open_now,
        bar_required=bar_required,
        festival_token=_rules_festival(raw),
        price_intent=price_intent,
    )
