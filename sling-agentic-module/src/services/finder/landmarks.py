"""Mumbai landmark gazetteer + resolution for landmark-aware discovery.

A *landmark* is a named place with coordinates — a beach, mall, station,
airport, temple, lake, park, promenade. When a diner asks for somewhere "near
<landmark>", we resolve the landmark to lat/lng and anchor the restaurant
search there (instead of silently dropping the word, which is the old bug:
"beer near beach" → a bar in Mira Road with no beach).

Two resolution modes:
  • NAMED      — "near Juhu beach", "near Phoenix mall", "near the airport"
                 → a specific gazetteer entry (nearest one when a name is
                 ambiguous, e.g. Phoenix → Kurla vs Lower Parel).
  • CATEGORY   — "near a beach", "near a mall" → the *category* with no specific
                 place; the caller lists the nearest instances and asks which.

Coordinates are approximate (within a few hundred metres) — plenty for a
"near" search that ranks by distance.
"""
from __future__ import annotations

import math
import re
from typing import Optional

# ── Gazetteer ──────────────────────────────────────────────────────────────
# Each entry: name (display), category, lat, lng, aliases (lowercase substrings
# that name THIS specific place). Keep aliases distinctive — bare area names
# (e.g. "juhu", "bandra") are deliberately NOT aliases so they stay area lookups;
# only the landmark-qualified forms ("juhu beach") resolve here.
LANDMARKS: list[dict] = [
    # ── Beaches & seafronts ──
    {"name": "Juhu Beach", "category": "beach", "lat": 19.0990, "lng": 72.8265, "aliases": ["juhu beach", "juhu chowpatty"]},
    {"name": "Versova Beach", "category": "beach", "lat": 19.1340, "lng": 72.8120, "aliases": ["versova beach", "versova chowpatty"]},
    {"name": "Aksa Beach", "category": "beach", "lat": 19.1750, "lng": 72.7960, "aliases": ["aksa beach", "aksa"]},
    {"name": "Madh Beach", "category": "beach", "lat": 19.1430, "lng": 72.7960, "aliases": ["madh beach", "madh island"]},
    {"name": "Marve Beach", "category": "beach", "lat": 19.1900, "lng": 72.7950, "aliases": ["marve beach", "marve"]},
    {"name": "Gorai Beach", "category": "beach", "lat": 19.2400, "lng": 72.7800, "aliases": ["gorai beach", "gorai"]},
    {"name": "Uttan Beach", "category": "beach", "lat": 19.2680, "lng": 72.7430, "aliases": ["uttan beach", "uttan", "dongri beach"]},
    {"name": "Dadar Chowpatty", "category": "beach", "lat": 19.0260, "lng": 72.8400, "aliases": ["dadar beach", "dadar chowpatty"]},
    {"name": "Girgaon Chowpatty", "category": "beach", "lat": 18.9540, "lng": 72.8120, "aliases": ["girgaon chowpatty", "chowpatty beach", "girgaum chowpatty"]},
    {"name": "Marine Drive", "category": "beach", "lat": 18.9430, "lng": 72.8230, "aliases": ["marine drive", "marine lines seafront", "queen's necklace"]},
    {"name": "Bandra Bandstand", "category": "beach", "parent": "bandra", "lat": 19.0440, "lng": 72.8190, "aliases": ["bandstand", "bandra bandstand", "band stand"]},
    {"name": "Carter Road Promenade", "category": "beach", "parent": "bandra", "lat": 19.0680, "lng": 72.8200, "aliases": ["carter road", "carter rd", "carter road promenade"]},
    {"name": "Worli Seaface", "category": "beach", "lat": 19.0090, "lng": 72.8130, "aliases": ["worli seaface", "worli sea face", "worli seaview"]},
    # ── Malls ──
    {"name": "Phoenix Marketcity Kurla", "category": "mall", "lat": 19.0860, "lng": 72.8890, "aliases": ["phoenix marketcity", "phoenix market city", "phoenix kurla", "marketcity kurla", "phoenix"]},
    {"name": "High Street Phoenix (Lower Parel)", "category": "mall", "lat": 18.9950, "lng": 72.8250, "aliases": ["high street phoenix", "phoenix palladium", "palladium", "phoenix lower parel", "phoenix mills", "phoenix"]},
    {"name": "Inorbit Mall Malad", "category": "mall", "lat": 19.1740, "lng": 72.8400, "aliases": ["inorbit malad", "inorbit mall malad", "inorbit"]},
    {"name": "Infiniti Mall Malad", "category": "mall", "lat": 19.1870, "lng": 72.8360, "aliases": ["infiniti malad", "infiniti mall malad", "infiniti"]},
    {"name": "Infiniti Mall Andheri", "category": "mall", "lat": 19.1390, "lng": 72.8310, "aliases": ["infiniti andheri", "infiniti mall andheri", "infiniti"]},
    {"name": "Oberoi Mall Goregaon", "category": "mall", "lat": 19.1740, "lng": 72.8650, "aliases": ["oberoi mall", "oberoi goregaon"]},
    {"name": "R City Mall Ghatkopar", "category": "mall", "lat": 19.0990, "lng": 72.9080, "aliases": ["r city", "rcity", "r-city", "r city ghatkopar"]},
    {"name": "Inorbit Mall Vashi", "category": "mall", "lat": 19.0640, "lng": 73.0010, "aliases": ["inorbit vashi", "inorbit mall vashi", "inorbit"]},
    {"name": "Viviana Mall Thane", "category": "mall", "lat": 19.2150, "lng": 72.9700, "aliases": ["viviana", "viviana mall", "viviana thane"]},
    {"name": "Korum Mall Thane", "category": "mall", "lat": 19.1900, "lng": 72.9650, "aliases": ["korum mall", "korum thane"]},
    # ── Airport ──
    {"name": "Mumbai Airport T2", "category": "airport", "lat": 19.0970, "lng": 72.8740, "aliases": ["t2", "terminal 2", "international airport", "sahar airport", "airport"]},
    {"name": "Mumbai Airport T1", "category": "airport", "lat": 19.0890, "lng": 72.8500, "aliases": ["t1", "terminal 1", "domestic airport", "santacruz airport", "airport"]},
    # ── Railway stations (major) ──
    {"name": "CSMT (CST)", "category": "station", "lat": 18.9400, "lng": 72.8350, "aliases": ["cst station", "csmt", "victoria terminus", "vt station"]},
    {"name": "Churchgate Station", "category": "station", "lat": 18.9320, "lng": 72.8270, "aliases": ["churchgate station"]},
    {"name": "Dadar Station", "category": "station", "lat": 19.0180, "lng": 72.8440, "aliases": ["dadar station"]},
    {"name": "Bandra Station", "category": "station", "lat": 19.0540, "lng": 72.8400, "aliases": ["bandra station"]},
    {"name": "Andheri Station", "category": "station", "lat": 19.1190, "lng": 72.8470, "aliases": ["andheri station"]},
    {"name": "Borivali Station", "category": "station", "lat": 19.2290, "lng": 72.8570, "aliases": ["borivali station"]},
    {"name": "Thane Station", "category": "station", "lat": 19.1860, "lng": 72.9750, "aliases": ["thane station"]},
    {"name": "Kurla Station", "category": "station", "lat": 19.0650, "lng": 72.8790, "aliases": ["kurla station"]},
    # ── Temples ──
    {"name": "Siddhivinayak Temple", "category": "temple", "lat": 19.0170, "lng": 72.8300, "aliases": ["siddhivinayak", "siddhi vinayak"]},
    {"name": "Mahalaxmi Temple", "category": "temple", "lat": 18.9780, "lng": 72.8090, "aliases": ["mahalaxmi temple", "mahalakshmi temple"]},
    {"name": "Haji Ali Dargah", "category": "temple", "lat": 18.9827, "lng": 72.8089, "aliases": ["haji ali"]},
    {"name": "Mount Mary Church", "category": "temple", "lat": 19.0450, "lng": 72.8200, "aliases": ["mount mary", "mt mary"]},
    {"name": "ISKCON Juhu", "category": "temple", "lat": 19.1080, "lng": 72.8270, "aliases": ["iskcon", "iskcon temple"]},
    # ── Lakes / parks / promenades ──
    {"name": "Powai Lake", "category": "lake", "lat": 19.1280, "lng": 72.9050, "aliases": ["powai lake"]},
    {"name": "Sanjay Gandhi National Park", "category": "park", "lat": 19.2150, "lng": 72.9110, "aliases": ["sanjay gandhi national park", "borivali national park", "sgnp", "national park"]},
    {"name": "Shivaji Park", "category": "park", "lat": 19.0280, "lng": 72.8390, "aliases": ["shivaji park"]},
    {"name": "Hanging Gardens", "category": "park", "lat": 18.9560, "lng": 72.8050, "aliases": ["hanging gardens", "hanging garden", "malabar hill garden"]},
    # ── Sub-areas within big, heterogeneous areas ── granular "in <sub-zone>"
    # search (Bandra is huge: Bandstand ≠ BKC ≠ Pali Hill). `parent` ties each to
    # its big area for the "narrow it" chips. Resolve as NAMED landmarks (there's
    # no "near a subarea" category ask), so the existing guard searches them.
    {"name": "BKC", "category": "subarea", "parent": "bandra", "lat": 19.0670, "lng": 72.8690, "aliases": ["bkc", "bandra kurla complex", "bandra kurla"]},
    {"name": "Pali Hill", "category": "subarea", "parent": "bandra", "lat": 19.0630, "lng": 72.8260, "aliases": ["pali hill", "pali naka", "pali village"]},
    {"name": "Linking Road", "category": "subarea", "parent": "bandra", "lat": 19.0600, "lng": 72.8340, "aliases": ["linking road", "linking rd"]},
    {"name": "Bandra East", "category": "subarea", "parent": "bandra", "lat": 19.0580, "lng": 72.8470, "aliases": ["bandra east", "kalanagar"]},
    {"name": "Lokhandwala", "category": "subarea", "parent": "andheri", "lat": 19.1300, "lng": 72.8250, "aliases": ["lokhandwala", "lokhandwala complex"]},
    {"name": "Versova", "category": "subarea", "parent": "andheri", "lat": 19.1340, "lng": 72.8120, "aliases": ["versova"]},
    {"name": "Four Bungalows", "category": "subarea", "parent": "andheri", "lat": 19.1240, "lng": 72.8260, "aliases": ["four bungalows", "4 bungalows"]},
    {"name": "Andheri West", "category": "subarea", "parent": "andheri", "lat": 19.1360, "lng": 72.8310, "aliases": ["andheri west"]},
    {"name": "Andheri East", "category": "subarea", "parent": "andheri", "lat": 19.1150, "lng": 72.8690, "aliases": ["andheri east"]},
    {"name": "Marol", "category": "subarea", "parent": "andheri", "lat": 19.1190, "lng": 72.8820, "aliases": ["marol"]},
    {"name": "Hiranandani Gardens", "category": "subarea", "parent": "powai", "lat": 19.1180, "lng": 72.9100, "aliases": ["hiranandani", "hiranandani gardens", "hiranandani powai"]},
    {"name": "Kamala Mills", "category": "subarea", "parent": "lower parel", "lat": 18.9940, "lng": 72.8250, "aliases": ["kamala mills", "kamala mill"]},
    {"name": "Todi Mills", "category": "subarea", "parent": "lower parel", "lat": 18.9980, "lng": 72.8270, "aliases": ["todi mills", "todi mill"]},
    {"name": "JVPD Scheme", "category": "subarea", "parent": "juhu", "lat": 19.1080, "lng": 72.8320, "aliases": ["jvpd", "jvpd scheme"]},
]

# Big, heterogeneous areas that have sub-zones worth narrowing to.
BIG_AREAS = {"bandra", "andheri", "powai", "lower parel", "juhu"}

# Category words → canonical category. Bare-category asks ("near a beach").
_CATEGORY_WORDS: dict[str, str] = {
    "beach": "beach", "beaches": "beach", "seaside": "beach", "seafront": "beach",
    "sea face": "beach", "seaface": "beach", "chowpatty": "beach", "seashore": "beach",
    "sea shore": "beach", "the sea": "beach", "waterfront": "beach", "shore": "beach",
    "mall": "mall", "malls": "mall", "shopping mall": "mall", "shopping centre": "mall",
    "shopping center": "mall",
    "station": "station", "railway station": "station", "train station": "station",
    "airport": "airport", "terminal": "airport",
    "temple": "temple", "mandir": "temple", "church": "temple",
    "lake": "lake", "talao": "lake",
    "park": "park", "garden": "park", "gardens": "park",
}

# Human label for a category (used in "which beach?" copy).
CATEGORY_LABEL = {
    "beach": "beach", "mall": "mall", "station": "station",
    "airport": "airport terminal", "temple": "temple", "lake": "lake", "park": "park",
    "subarea": "area",
}

# Phrases that mean "the user themselves", NOT a landmark — keep these as near-me.
_SELF_WORDS = {"me", "here", "us", "my place", "my location", "my area", "you", "nearby", "my home"}

# Prepositions that introduce a landmark in "<food> near <landmark>".
_NEAR_RE = re.compile(
    r"\b(?:near(?:by)?|close to|next to|beside|right by|by the|around|opposite|behind|facing|overlooking)\s+(?:the\s+|a\s+|an\s+)?(.+?)(?:\s+(?:in|under|below|for|tonight|today|now|please|with|that|which|under)\b|[.,!?]|$)",
    re.IGNORECASE,
)


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in km."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _extract_near_phrase(text: str) -> Optional[str]:
    """Pull the '<landmark>' out of '<food> near <landmark>'. None if no 'near'
    clause, or if it's a self-reference ('near me')."""
    m = _NEAR_RE.search(text or "")
    if not m:
        return None
    phrase = m.group(1).strip().lower().strip(" .,!?")
    if not phrase or phrase in _SELF_WORDS:
        return None
    # "near me" variants sometimes slip through with trailing words.
    if phrase.split()[0] in {"me", "here"}:
        return None
    return phrase


def _match_named(phrase_or_text: str) -> list[dict]:
    """All gazetteer entries whose alias appears in the text. Longest alias wins
    per entry; multiple distinct entries → ambiguous (caller picks nearest)."""
    t = f" {(phrase_or_text or '').lower()} "
    hits: list[tuple[int, dict]] = []
    for e in LANDMARKS:
        best = 0
        for a in e["aliases"]:
            if a in t.replace(",", " "):
                best = max(best, len(a))
        if best:
            hits.append((best, e))
    # Sort by alias specificity (longer = more specific match).
    hits.sort(key=lambda h: h[0], reverse=True)
    return [e for _, e in hits]


def _match_category(phrase_or_text: str) -> Optional[str]:
    """Canonical category if the text contains a category word. Longest word wins
    (so 'shopping mall' beats 'mall')."""
    t = f" {(phrase_or_text or '').lower()} "
    best_word, best_cat = "", None
    for word, cat in _CATEGORY_WORDS.items():
        if f" {word} " in t or f" {word}" in t or t.strip().endswith(word):
            if len(word) > len(best_word):
                best_word, best_cat = word, cat
    return best_cat


def nearest_of_category(category: str, lat: Optional[float], lng: Optional[float], k: int = 3) -> list[dict]:
    """The k nearest landmarks of `category` to (lat,lng). When location is
    unknown, returns the most prominent ones (gazetteer order) for that category."""
    pool = [e for e in LANDMARKS if e["category"] == category]
    if lat is None or lng is None:
        return pool[:k]
    ranked = sorted(pool, key=lambda e: haversine_km(lat, lng, e["lat"], e["lng"]))
    return ranked[:k]


def resolve_landmark(text: str, lat: Optional[float] = None, lng: Optional[float] = None) -> Optional[dict]:
    """Resolve free text to ONE specific landmark entry, or None. When a name is
    ambiguous (e.g. 'phoenix' → Kurla & Lower Parel), pick the nearest to the
    user; without coords, the first (most prominent) match."""
    named = _match_named(text)
    if not named:
        return None
    if len(named) == 1 or lat is None or lng is None:
        return named[0]
    # Disambiguate by proximity to the user.
    return min(named, key=lambda e: haversine_km(lat, lng, e["lat"], e["lng"]))


def detect_landmark_intent(text: str) -> Optional[dict]:
    """Classify a message's landmark intent. Returns one of:
        {"kind": "named",    "entry": <gazetteer entry>, "phrase": str}
        {"kind": "category", "category": str,            "phrase": str}
        None  (no landmark intent — plain area/cuisine query, or 'near me')

    A specific named landmark wins over a bare category (so 'juhu beach' →
    named Juhu Beach, while 'a beach' → category beach). Resolution scans the
    'near <X>' clause first, then falls back to the whole message so phrasings
    like 'beachside bar' or 'Juhu Beach cafe' still match.
    """
    if not text:
        return None
    phrase = _extract_near_phrase(text)
    scope = phrase if phrase else text

    named = _match_named(scope)
    if named:
        return {"kind": "named", "entry": named[0], "phrase": phrase or named[0]["name"].lower()}

    cat = _match_category(scope)
    if cat:
        return {"kind": "category", "category": cat, "phrase": phrase or cat}

    return None


def _norm_big_area(name: str) -> Optional[str]:
    """Normalise an area name to its big-area key (strips West/East/etc.).
    'Bandra West' / 'bandra east' → 'bandra'. None if not a known big area."""
    a = " ".join((name or "").lower().split())
    for suffix in (" west", " east", " north", " south", " (w)", " (e)", " w", " e"):
        if a.endswith(suffix):
            a = a[: -len(suffix)].strip()
    return a if a in BIG_AREAS else None


def detect_big_area(text: str) -> Optional[str]:
    """The big area named in the text (for 'narrow it' chips), or None. Returns
    None when a specific sub-zone is already named (no need to narrow)."""
    t = f" {(text or '').lower()} "
    for big in BIG_AREAS:
        if f" {big} " in t or f" {big}," in t or t.rstrip().endswith(big):
            # already narrowed? then don't offer to narrow again
            sub = detect_landmark_intent(text)
            if sub and sub.get("kind") == "named" and sub["entry"].get("parent") == big:
                return None
            return big
    return None


def subzones_for(area_name: str, k: int = 6) -> list[dict]:
    """Sub-zone entries belonging to a big area (for 'narrow it' chips)."""
    a = _norm_big_area(area_name) or " ".join((area_name or "").lower().split())
    return [e for e in LANDMARKS if e.get("parent") == a][:k]


def strip_landmark_phrase(text: str) -> str:
    """Remove the 'near <landmark>' clause from a query so it doesn't pollute
    cuisine/area parsing once we've anchored the search on the landmark's
    coords. Leaves the food/vibe intent ('drink beer', 'cozy cafe')."""
    if not text:
        return text
    cleaned = _NEAR_RE.sub(" ", text)
    return re.sub(r"\s{2,}", " ", cleaned).strip(" .,-")


# ── Conversation planner ────────────────────────────────────────────────────
# Decides, for the current concierge turn, whether to (a) ask which landmark of
# a category, (b) search around a resolved landmark, or (c) do nothing (fall
# through to the normal LLM). Deterministic so it's reliable across the cheap
# model — the LLM only writes the natural-language framing of the result.

def _role(t) -> str:
    return (t.get("role") if isinstance(t, dict) else getattr(t, "role", "")) or ""


def _content(t) -> str:
    return (t.get("content") if isinstance(t, dict) else getattr(t, "content", "")) or ""


_TRIVIAL_FOOD = {"", "near", "nearby", "near me", "here", "a place", "somewhere"}


def _food_intent(message: str, history: Optional[list]) -> str:
    """The food/vibe part of the request, with the landmark clause stripped.
    When the current message is essentially just a landmark pick (e.g. the user
    tapped a 'near Juhu Beach' chip → no food words), pull the food intent from
    the earlier turn that carried the landmark ask ('drink beer near beach')."""
    f = strip_landmark_phrase(message).strip()
    if len(f) >= 3 and f.lower() not in _TRIVIAL_FOOD:
        return f
    for t in reversed(history or []):
        if _role(t) != "user":
            continue
        c = _content(t)
        if detect_landmark_intent(c):
            ff = strip_landmark_phrase(c).strip()
            if len(ff) >= 3 and ff.lower() not in _TRIVIAL_FOOD:
                return ff
    return f or (message or "").strip()


# Words too generic to identify ONE landmark within a category (so "beach"
# alone doesn't match every beach). The category word + structural words.
_GENERIC_TOKENS = set(_CATEGORY_WORDS.keys()) | {
    "the", "mumbai", "road", "drive", "national", "lines", "sea", "high",
    "street", "great", "marine",  # "marine" alone is ambiguous; "marine drive" is named earlier
}


def _active_category(history: Optional[list], lookback: int = 6) -> Optional[str]:
    """The landmark category currently in play, from the most recent user turn
    (within the last few) that expressed a landmark intent. This is what lets a
    bare reply ('Juhu', 'Gorai') after 'near beach' resolve to a BEACH rather
    than an area."""
    for t in reversed((history or [])[-lookback:]):
        if _role(t) != "user":
            continue
        pi = detect_landmark_intent(_content(t))
        if pi:
            return pi["category"] if pi["kind"] == "category" else pi["entry"]["category"]
    return None


def _resolve_within_category(text: str, category: str, lat: Optional[float], lng: Optional[float]) -> Optional[dict]:
    """Match a bare reply ('Juhu', 'Gorai West', 'versova') to ONE landmark of
    `category` by its distinctive name token. Nearest wins on ties."""
    t = f" {(text or '').lower().strip()} "
    bare = (text or "").lower().strip()
    cands: list[dict] = []
    for e in LANDMARKS:
        if e["category"] != category:
            continue
        toks = {e["name"].split()[0].lower()}
        for a in e["aliases"]:
            toks.add(a.split()[0])
        toks = {tok for tok in toks if len(tok) >= 3 and tok not in _GENERIC_TOKENS}
        if any(f" {tok} " in t or bare == tok for tok in toks):
            cands.append(e)
    if not cands:
        return None
    if len(cands) == 1 or lat is None or lng is None:
        return cands[0]
    return min(cands, key=lambda e: haversine_km(lat, lng, e["lat"], e["lng"]))


def _last_assistant_was_landmark_prompt(history: Optional[list]) -> bool:
    """True if our most recent assistant turn was one of our landmark prompts
    ('Which beach?', 'try a nearby beach', 'couldn't find…') — so we don't loop
    re-asking when the user's reply wasn't a recognised landmark. Excludes the
    generic 'Which area are you in?' clarifier."""
    for t in reversed(history or []):
        if _role(t) != "assistant":
            continue
        c = _content(t).lower()
        if c.startswith("which ") and "area" in c:
            return False
        return (
            c.startswith("which ")
            or "nearby" in c
            or "couldn't find" in c
            or "another option" in c
            or "closest to you" in c
        )
    return False


def plan_landmark_turn(message: str, history: Optional[list], lat: Optional[float], lng: Optional[float]) -> Optional[dict]:
    """Plan the landmark action for this turn. Returns None to fall through.

        {"type": "search", "entry": <landmark>, "query": "<food intent>"}
        {"type": "ask", "category": str, "label": str, "options": [names]}
    """
    cur = detect_landmark_intent(message)

    # 1. An explicit landmark in THIS message always wins ("near juhu beach",
    #    "near phoenix mall") — search there, never reuse stale context.
    if cur and cur["kind"] == "named":
        entry = resolve_landmark(cur["phrase"], lat, lng) or cur["entry"]
        return {"type": "search", "entry": entry, "query": _food_intent(message, history)}

    # 2. A bare reply ('Juhu', 'Gorai') inside an active landmark-category
    #    context resolves to THAT landmark (context disambiguates area-vs-place).
    active = _active_category(history)
    if active:
        entry = _resolve_within_category(message, active, lat, lng)
        if entry:
            # The current message is just the landmark pick ("Juhu") — the food
            # intent comes from the earlier turn that carried it ("drink beer").
            return {"type": "search", "entry": entry,
                    "query": _food_intent("", history) or _food_intent(message, history)}

    # 3. A new bare category in this message becomes the active one.
    if cur and cur["kind"] == "category":
        active = cur["category"]

    if not active:
        return None
    # 4. We have an active category but no resolved place. Ask which (nearest)
    #    once we know the diner's location — but never loop on the same ask.
    if lat is None or lng is None:
        return None
    if _last_assistant_was_landmark_prompt(history):
        return None
    opts = nearest_of_category(active, lat, lng, 3)
    return {"type": "ask", "category": active,
            "label": CATEGORY_LABEL.get(active, active),
            "options": [o["name"] for o in opts]}
