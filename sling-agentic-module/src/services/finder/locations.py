"""Plan 6 Layer 2 — robust AREA/locality resolution so a TYPED location resolves
as well as a tapped chip. Alias map (colloquial → canonical) + exact/substring +
difflib fuzzy match against the catalog's known areas. Returns resolved /
ambiguous / unknown; the concierge (Layer 3) turns ambiguous/unknown into a
disambiguation chip-question. POIs ('near phoenix') stay in landmarks.py."""
from __future__ import annotations

import difflib
import re

_ALIAS_MAP = {
    "bkc": "bandra kurla complex",
    "sobo": "colaba", "so bo": "colaba", "south bombay": "colaba",
    "south mumbai": "colaba", "town": "fort", "ccity": "colaba",
    "lokhandwala andheri": "lokhandwala",
    "amboli": "andheri west", "four bungalows": "andheri west",
    "seven bungalows": "andheri west", "yari road": "versova",
    "hiranandani": "powai", "hiranandani powai": "powai",
    "linking road": "bandra west", "hill road": "bandra west",
    "pali hill": "bandra west", "pali naka": "bandra west",
    "carter road": "bandra west", "bandstand": "bandra west",
    "kemps corner": "kemps corner", "nepean sea road": "malabar hill",
    "lbs": "kurla", "ghatla": "chembur", "the suburbs": "andheri",
    "western suburbs": "andheri", "central suburbs": "ghatkopar",
}

_CLEAN_RE = re.compile(r"[^a-z\s]")


def _clean(text: str) -> str:
    return _CLEAN_RE.sub("", (text or "").lower()).strip()


def normalize_alias(text: str) -> str:
    """Map a colloquial/abbreviated location to its canonical form (or return the
    cleaned text unchanged)."""
    c = _clean(text)
    return _ALIAS_MAP.get(c, c)


def _resolved(area: str, matched: str) -> dict:
    return {"status": "resolved", "area": area, "matched": matched}


# Junk catalog 'areas' that are really just generic suffix words — never a
# standalone area. (A real area always has a distinguishing token: 'andheri
# west' resolves via 'andheri', not 'west'.)
_GENERIC_AREA_FRAGMENTS = {
    "road", "west", "east", "north", "south", "nagar", "marg", "mumbai",
    "navi mumbai", "station", "bazaar", "market", "chowk", "gali", "cross",
    "lane", "colony", "sector", "phase", "wadi", "road no", "highway",
    "circle", "junction", "naka", "chowpaty",
}


def resolve_location(text: str, known_areas: list[str], *, fuzzy_cutoff: float = 0.82) -> dict:
    """Resolve a typed location against the catalog's known area/subArea strings.
    Returns {status: resolved, area} | {status: ambiguous, options} |
    {status: unknown, query}. `known_areas` are canonical (any case)."""
    norm = normalize_alias(text)
    if not norm:
        return {"status": "unknown", "query": text}
    known_l = [a.lower() for a in known_areas if a]

    for a in known_l:
        if norm == a:
            return _resolved(a, text)
    # typed area is MORE specific than a known one (known appears as a WHOLE WORD
    # in norm, e.g. 'bandra' in 'bandra west') → use the most specific such match.
    # Word-boundary (NOT bare substring) so a junk short catalog area like 'ra'
    # can't match inside 'bandra' and drag the search to Vasai-Vi-RA / Mi-RA.
    # GENERIC FRAGMENTS are junk catalog 'areas' (a bare 'Road'/'West'/'Nagar')
    # that must NEVER be a standalone resolved area — otherwise 'Mohammed Ali
    # Road' word-matches the catalog area 'road' and the search silently leaks
    # to Mira Road / MG Road 25km away (live bug 2026-06-13).
    contained = sorted(
        [a for a in known_l
         if a and a not in _GENERIC_AREA_FRAGMENTS
         and re.search(rf"\b{re.escape(a)}\b", norm)],
        key=len, reverse=True,
    )
    if contained:
        return _resolved(contained[0], text)
    # typed area is a PARENT/prefix of known sub-areas (norm ⊂ known, e.g.
    # 'bandra' ⊂ 'bandra (w)'/'bandra east') → resolve to the typed parent
    # itself; the downstream area filter regex-matches area OR subArea, so the
    # parent already covers every sub-area. NOT ambiguous (a clean parent area
    # must never trigger a "did you mean?" — that derails the narrowing flow).
    if any(norm in a for a in known_l):
        return _resolved(norm, text)
    # Score all candidates; sort descending by ratio.
    _DOMINANCE_GAP = 0.06
    scored = sorted(
        [(difflib.SequenceMatcher(None, norm, a).ratio(), a) for a in known_l],
        reverse=True,
    )
    top_ratio, top_area = scored[0]
    if top_ratio < fuzzy_cutoff:
        return {"status": "unknown", "query": text}
    # If top candidate dominates the second by ≥ _DOMINANCE_GAP, resolve it.
    second_ratio = scored[1][1] and scored[1][0] if len(scored) > 1 else 0.0
    if len(scored) < 2 or top_ratio - scored[1][0] >= _DOMINANCE_GAP:
        return _resolved(top_area, text)
    # Otherwise collect all that meet the cutoff and surface as ambiguous.
    close = [a for r, a in scored if r >= fuzzy_cutoff]
    if len(close) == 1:
        return _resolved(close[0], text)
    return {"status": "ambiguous", "options": close[:3], "query": text}


# ── cached known-area vocabulary from the catalog ──────────────────────────
# Mirror the same Motor accessor the orchestrator uses (a local _db() that
# lazily creates an AsyncIOMotorClient from settings.mongodb_uri).  The
# monkeypatch in tests replaces this module-level _db, so it MUST be a
# module attribute.

_locations_client = None


def _db():
    global _locations_client
    if _locations_client is None:
        from motor.motor_asyncio import AsyncIOMotorClient
        from src.config.settings import settings
        kwargs = {"serverSelectionTimeoutMS": 5000}
        if getattr(settings, "mongodb_tls_skip_verify", False):
            kwargs["tlsAllowInvalidCertificates"] = True
        _locations_client = AsyncIOMotorClient(settings.mongodb_uri, **kwargs)
    return _locations_client.get_default_database()


_known_cache: list[str] = []


async def known_areas() -> list[str]:
    """Distinct lowercased area + subArea strings from the catalog (cached for the
    process). The fuzzy/validation vocabulary for resolve_location."""
    if _known_cache:
        return _known_cache
    db = _db()
    areas = await db.finderrestaurants.distinct("area")
    subs = await db.finderrestaurants.distinct("subArea")
    seen: list[str] = []
    out: list[str] = []
    for v in [*areas, *subs]:
        s = (str(v or "")).strip().lower()
        if s and s not in seen:
            seen.append(s)
            out.append(s)
    _known_cache.extend(out)
    return out
