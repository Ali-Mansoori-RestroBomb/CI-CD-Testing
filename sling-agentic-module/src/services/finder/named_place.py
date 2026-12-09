"""Named-venue resolution for the concierge.

The LLM parser (query_understanding) extracts `named_place` — the venue name the
diner referenced, in ANY phrasing ("how is Therapy borivali", "what to order at
chadhas", "is that pasta hub place good"). This module does the OTHER half:
resolve that name against the catalog so the concierge can answer about the REAL
place. Splitting the work this way — LLM understands the phrase, the catalog
resolves the name — is what makes it robust without regex whack-a-mole AND
hallucination-safe (the LLM never invents a restaurant; resolution requires a
real catalog hit).

resolve_place(coll, name, area_hint="") -> {slug, name, area} | None
"""
from __future__ import annotations

import re
from difflib import SequenceMatcher
from typing import Any

from src.services.finder import name_search

_MIN_NAME_CHARS = 3
_FUZZY_RATIO = 0.82   # typo tolerance: "chadhass"≈"chadhas", "therpy"≈"therapy"

# Defense-in-depth: the LLM is the real category filter (it nulls
# cuisines/dishes/vibes), but if it ever slips and hands us a bare category word
# we must not resolve it to a place literally named "Food"/"Pizza"/"Cafe".
_NEVER_A_NAME = frozenset("""
food foods pizza cafe coffee bar club pub lounge restaurant hotel dhaba drinks
biryani dessert desserts chinese italian thali dosa momos snacks lunch dinner
breakfast brunch cuisine place places spot spots the you me it here there this
that some any good best nice cool ok thanks
""".split())


def _norm(s: str) -> str:
    # Drop apostrophes WITHOUT a space so "chadha's"→"chadhas", "mcdonald's"→
    # "mcdonalds" (else they'd never prefix-match a user's "chadhas"/"mcdonalds").
    s = (s or "").lower().replace("'", "").replace("’", "")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def _strong_match(candidate: str, name: str) -> bool:
    """True when `candidate` is a confident match for catalog `name` — exact, a
    prefix, a ≥2-token subset ('pasta hub' → 'Pasta Hub - Mumbai'), OR a typo
    within ~1-2 edits of the name's leading tokens ('chadhass' → "Chadha's…",
    'therpy' → 'THERAPY…'). Atlas already did fuzzy retrieval; this just confirms
    the top hit is genuinely the typed name, not a loose neighbour."""
    c, n = _norm(candidate), _norm(name)
    if not c or not n:
        return False
    if c == n or n.startswith(c) or c.startswith(n):
        return True
    ct, nt = c.split(), n.split()
    cts, nts = set(ct), set(nt)
    if len(cts) >= 2 and cts.issubset(nts) and len(cts) >= len(nts) - 2:
        return True
    # fuzzy: compare against the name's leading tokens (same token count) so a
    # typo'd "chadhass" still matches "chadha's the north indian food corner".
    head = " ".join(nt[: max(1, len(ct))])
    return len(c) >= 4 and SequenceMatcher(None, c, head).ratio() >= _FUZZY_RATIO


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


async def resolve_place(coll, name: str, area_hint: str = "") -> dict | None:
    """Resolve an LLM-extracted venue name to a catalog doc (or None).

    Exact-name match first, then the typo-tolerant Atlas `name_search`; prefer a
    result in `area_hint`. A confident match is required (exact / prefix / strong
    token-subset) so a not-in-catalog name returns None rather than a wrong place.
    """
    name = (name or "").strip()
    if len(name) < _MIN_NAME_CHARS or _norm(name) in _NEVER_A_NAME:
        return None

    # 1) exact name match — strongest signal
    best = _pick_best(await _exact_name(coll, name), area_hint)
    if best:
        return {"slug": best["finderSlug"], "name": best["name"], "area": best.get("area")}

    # 2) fuzzy name_search — accept only a STRONG match
    try:
        fuzzy = await name_search.search_restaurants(coll, name, 8)
    except Exception:
        fuzzy = []
    strong = [r for r in fuzzy if _strong_match(name, r.get("name") or "")]
    best = _pick_best([{**r, "finderSlug": r["slug"]} for r in strong], area_hint)
    if best:
        return {"slug": best.get("slug") or best.get("finderSlug"),
                "name": best["name"], "area": best.get("area")}
    return None
