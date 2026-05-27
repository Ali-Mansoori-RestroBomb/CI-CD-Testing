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
        strict = bool(dishes or activities or specialty)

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
        )
    except Exception as e:
        log.warning("claude failed (%s) — falling back to rules", e)
        return _rule_based_parse(
            raw,
            rule_dishes=rule_dishes,
            rule_activities=rule_activities,
            rule_audience=rule_audience,
            rule_specialty=rule_specialty,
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

    # Audience is a softer signal — see notes in understand() above.
    strict = bool(dishes or activities or specialty)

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
    )
