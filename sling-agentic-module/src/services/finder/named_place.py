"""Named-venue interceptor for the concierge.

The concierge could answer about a place *already on screen* but had no way to
resolve a COLD named reference — "how is Therapy borivali?", "tell me about
Tight House". It silently ran a generic recommend and returned random places
(live bug, confirmed 2026-06-15). This module detects that the diner named a
specific venue and resolves it against the catalog so the concierge can show
THAT place instead of guessing.

Two stages, both deterministic + cheap (no LLM):
  detect_candidate(message) -> the bare venue name, or None if the message is a
      category/vibe query ("cafe in borivali", "cozy date night").
  resolve_place(coll, candidate) -> the matched catalog doc, or None.

Conservative by design: a false negative (miss a name) just falls through to
today's behaviour; a false positive (hijack a real recommend) is the thing we
must avoid — so resolution requires a strong match.
"""
from __future__ import annotations

import re
from typing import Any

from src.services.finder import name_search

# Tokens that signal a CATEGORY / CUISINE / VIBE — never a venue name on their
# own. If every token of the candidate is in here, it's a recommend query, not
# a place lookup. (Multi-word categories like "ice cream" are covered because
# BOTH "ice" and "cream" are listed.)
_STOP = frozenset("""
cafe cafes coffee restaurant restaurants resto club clubs bar bars pub pubs
lounge lounges hotel dhaba eatery joint joints food foods place places spot
spots somewhere anywhere thing things option options
pizza pizzas burger burgers biryani ice cream icecream chinese dessert desserts
tea chai breakfast brunch lunch dinner snack snacks drink drinks cocktail
cocktails beer wine thali dosa idli momos momo frankie frankies sandwich
sandwiches roll rolls wrap shawarma pasta noodles sushi ramen seafood fish bbq
barbecue grill kebab kebabs chaat sweets bakery patisserie cake cakes juice
shake shakes paratha pav bhaji vada misal poha
south north indian italian mexican japanese korean thai asian continental
mughlai punjabi gujarati maharashtrian chinese lebanese arabic persian tibetan
veg vegan jain nonveg eggless pure
date romantic cozy comfy comfort family families friend friends couple solo
party night nightlife late cheap cheaper budget affordable fancy premium luxury
luxe rooftop terrace quiet calm lively fun vibe vibes healthy hangout chill
classy upscale
near nearby around me here good best better famous top great nice amazing
something anything everything open now today tonight
""".split())

# Lead phrases that introduce a named place: "how is X", "tell me about X".
# Their presence is a STRONG signal — it lowers the match bar in resolve_place.
_LEAD_RX = re.compile(
    r"^\s*(?:"
    r"how(?:'?s|s| is| are| about)|what(?:'?s|s| about)|whats|"
    r"tell me about|tell me|do you know|have you (?:heard|been to)|heard of|"
    r"is|are|was|review[s]? of|rating[s]? of|ratings? for|about|"
    r"kaisa hai|kaisi hai|kaisa h|kaisi h|kaise hai|kaisa hai\??"
    r")\s+",
    re.I,
)

# Trailing fluff to strip: "...any good?", "...good?", "...kaisa hai?".
_TRAIL_RX = re.compile(
    r"\s*(?:any good|good|nice|worth it|kaisa hai|kaisi hai|review[s]?)?\s*\?*\s*$",
    re.I,
)

# Connector/filler words — ignorable when deciding whether a fragment is "all
# category" (so "cafe in borivali" reduces to {cafe, borivali}, and the
# name-part "cafe" / "cafe in" is recognised as category-only, not a venue).
_CONNECTORS = frozenset(
    "in at on of for to the a an near nearby around by with this that some any "
    "under over below above less more than rs inr rupees rupee within upto".split()
)

_MAX_NAME_TOKENS = 5
_MIN_NAME_CHARS = 3


def _all_filler(name_part: str) -> bool:
    """True when every token is a category/cuisine/vibe or a connector — i.e.
    the fragment names no real venue ('cafe', 'cafe in', 'the bar')."""
    toks = [re.sub(r"[^a-z0-9]", "", t.lower()) for t in name_part.split()]
    toks = [t for t in toks if t]
    return (not toks) or all(
        t.isdigit() or t in _STOP or t in _CONNECTORS for t in toks
    )


def detect_candidate(message: str) -> tuple[str | None, bool]:
    """Return (candidate_name, had_lead_phrase).

    candidate_name is None when the message is a category/vibe query or doesn't
    look like a venue reference. had_lead_phrase is True when an explicit
    "how is / tell me about / is …" framing was present (used to relax the
    match bar in resolve_place).
    """
    if not message:
        return None, False
    raw = message.strip()
    lead = _LEAD_RX.match(raw)
    had_lead = bool(lead)
    rest = raw[lead.end():] if lead else raw
    rest = _TRAIL_RX.sub("", rest).strip()
    if not rest or len(rest) < _MIN_NAME_CHARS:
        return None, had_lead

    tokens = [t for t in re.split(r"\s+", rest) if t]
    if not tokens or len(tokens) > _MAX_NAME_TOKENS:
        return None, had_lead

    # Pure category/vibe/budget query → not a place lookup.
    if _all_filler(rest):
        return None, had_lead

    return rest, had_lead


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def _strong_match(candidate: str, name: str) -> bool:
    """True when `candidate` is a confident match for catalog `name` —
    exact, a prefix, or a full token-subset (handles 'pasta hub' →
    'Pasta Hub - Mumbai')."""
    c, n = _norm(candidate), _norm(name)
    if not c or not n:
        return False
    if c == n or n.startswith(c) or c.startswith(n):
        return True
    ct, nt = set(c.split()), set(n.split())
    # all candidate tokens present in the name, and they cover most of the name
    return ct and ct.issubset(nt) and len(ct) >= max(1, len(nt) - 2)


async def _exact_name(coll, name_part: str, limit: int = 10) -> list[dict[str, Any]]:
    """Anchored case-insensitive exact-name match, Google-sourced only."""
    rx = f"^\\s*{re.escape(name_part.strip())}\\s*$"
    cursor = coll.find(
        {"name": {"$regex": rx, "$options": "i"}, "sources.google": {"$exists": True}},
        {"finderSlug": 1, "name": 1, "area": 1, "_id": 0,
         "sources.google.userRatingsTotal": 1, "sources.google.rating": 1},
    )
    return await cursor.to_list(length=limit)


def _pick_best(matches: list[dict], area_hint: str) -> dict | None:
    """Prefer a match whose area contains the hint; else the most-reviewed."""
    if not matches:
        return None
    if area_hint:
        ah = _norm(area_hint)
        in_area = [m for m in matches if ah and ah in _norm(m.get("area") or "")]
        if in_area:
            matches = in_area

    def _reviews(m):
        g = (m.get("sources") or {}).get("google") or {}
        return g.get("userRatingsTotal") or 0
    return sorted(matches, key=_reviews, reverse=True)[0]


async def resolve_place(coll, candidate: str, had_lead: bool = False) -> dict | None:
    """Resolve a candidate venue name to a catalog doc (or None).

    Tries progressively shorter name parts (the trailing token is usually an
    area — "therapy borivali" → name "therapy", area "borivali"), exact-name
    first then fuzzy name_search. Returns {slug, name, area} on a confident
    match, else None.
    """
    cand = (candidate or "").strip()
    if len(cand) < _MIN_NAME_CHARS:
        return None
    tokens = cand.split()
    # name part = full, then drop the last 1–2 tokens (likely the area)
    for cut in range(0, min(3, len(tokens))):
        name_part = " ".join(tokens[: len(tokens) - cut]).strip()
        area_part = " ".join(tokens[len(tokens) - cut:]).strip()
        if len(name_part) < _MIN_NAME_CHARS:
            break
        # A name-part that's purely category/connector words ('cafe', 'cafe in')
        # must never match a literal place named "Cafe" — skip it.
        if _all_filler(name_part):
            continue

        # 1) exact name match — strongest signal
        exact = await _exact_name(coll, name_part)
        best = _pick_best(exact, area_part)
        if best:
            return {"slug": best["finderSlug"], "name": best["name"], "area": best.get("area")}

        # 2) fuzzy name_search — only accept a STRONG match
        try:
            fuzzy = await name_search.search_restaurants(coll, name_part, 8)
        except Exception:
            fuzzy = []
        strong = [r for r in fuzzy if _strong_match(name_part, r.get("name") or "")]
        # Without a lead phrase, a bare query is ambiguous — require an
        # exact-ish (prefix) hit, not just a token-subset, to avoid hijacking.
        if not had_lead:
            strong = [r for r in strong
                      if _norm(r["name"]).startswith(_norm(name_part))
                      or _norm(name_part).startswith(_norm(r["name"]))]
        best = _pick_best([{**r, "finderSlug": r["slug"]} for r in strong], area_part)
        if best:
            return {"slug": best.get("slug") or best.get("finderSlug"),
                    "name": best["name"], "area": best.get("area")}
    return None
