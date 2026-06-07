"""Festival + season calendar for v0 ranking boosts.

A2.4 from docs/finder/v0-roadmap.md. The parser already extracts festival
tokens (diwali, eid_ramzan, holi, christmas, etc.). This module:

1. Maps each festival to the cuisine/dish/dietary attributes that should
   be boosted during that festival's eating window.
2. Hardcodes 2026 IST date ranges per festival so even queries WITHOUT
   explicit festival mention get a contextual boost when relevant
   (e.g. "best sweets near me" during Diwali week → mithai shops surface).

Lunar-calendar festivals (Diwali, Eid, etc.) have date windows
specifically for 2026. Refresh per year via a yearly calendar update.

Returns (festival_key, attribute_map) tuples so the scorer can match
against the doc's enrichment fields.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Optional

IST = timezone(timedelta(hours=5, minutes=30))


# ── 2026 festival windows (IST, inclusive) ─────────────────────────────
# Lunar-calendar dates are best-effort approximations from Indian
# almanac sources. Update yearly.
FESTIVAL_WINDOWS_2026: dict[str, tuple[date, date]] = {
    "holi":             (date(2026, 3, 4),  date(2026, 3, 5)),
    "eid_ramzan":       (date(2026, 2, 18), date(2026, 3, 22)),  # Ramadan + Eid al-Fitr
    "eid_adha":         (date(2026, 5, 27), date(2026, 5, 28)),
    "ganesh_chaturthi": (date(2026, 9, 14), date(2026, 9, 25)),
    "navratri":         (date(2026, 10, 13), date(2026, 10, 21)),
    "karwa_chauth":     (date(2026, 11, 11), date(2026, 11, 11)),
    "diwali":           (date(2026, 11, 7),  date(2026, 11, 11)),
    "christmas":        (date(2026, 12, 18), date(2026, 12, 25)),
    "new_year":         (date(2026, 12, 28), date(2027, 1, 2)),
    # IPL 2026 typical window (auction → finals). Refresh yearly.
    "ipl_season":       (date(2026, 3, 22), date(2026, 5, 26)),
}


# ── Festival → attribute boost map ─────────────────────────────────────
# When a festival is active OR explicitly named in the query, boost docs
# whose enrichment fields match these. Boost values are additive in the
# scorer — calibrated so they bump matching docs by ~1 score-point.
FESTIVAL_BOOST_MAP: dict[str, dict[str, list[str] | float]] = {
    "diwali": {
        "specialty": ["gujarati", "rajasthani", "marwari", "sindhi", "modern-indian"],
        "dishes": [
            "jalebi", "kaju katli", "soan papdi", "gulab jamun", "rasmalai",
            "mithai", "mohanthal", "imarti", "phirni",
        ],
        "boost": 1.0,
    },
    "eid_ramzan": {
        "dietary": ["halal_certified"],
        "specialty": ["bohri", "mughlai", "awadhi", "hyderabadi", "mappila"],
        "dishes": [
            "biryani", "haleem", "kebab", "nihari", "sheer kurma",
            "mutton biryani", "hyderabadi biryani", "lucknowi biryani",
            "galouti kebab", "shahi tukda",
        ],
        "boost": 1.5,
    },
    "eid_adha": {
        "dietary": ["halal_certified"],
        "dishes": ["biryani", "mutton biryani", "korma", "kebab", "raan"],
        "boost": 1.2,
    },
    "holi": {
        "dishes": ["thandai", "gujiya", "puran poli", "rose thandai", "bhang thandai"],
        "boost": 0.8,
    },
    "ganesh_chaturthi": {
        "dishes": ["modak", "ukadiche modak", "puran poli"],
        "specialty": ["maharashtrian"],
        "boost": 1.0,
    },
    "navratri": {
        "dietary": ["sattvic", "no_onion_garlic", "pure_veg"],
        "dishes": ["sabudana khichdi", "sabudana vada", "vrat thali", "kuttu", "samak"],
        "boost": 1.2,
    },
    "karwa_chauth": {
        "dietary": ["sattvic", "pure_veg"],
        "specialty": ["punjabi-dhaba"],
        "dishes": ["thali", "sargi"],
        "boost": 0.6,
    },
    "christmas": {
        "specialty": ["continental", "italian-trattoria", "french-bistro"],
        "dishes": ["plum cake", "roast", "wine", "carbonara", "tiramisu"],
        "boost": 1.0,
    },
    "new_year": {
        "specialty": ["continental", "italian-trattoria", "spanish-tapas"],
        "boost": 0.6,
    },
    "ipl_season": {
        "activities": ["sports_screening"],
        "boost": 1.5,
    },
}


def current_festival(when: datetime | None = None) -> Optional[str]:
    """Return the festival key whose window includes `when` (IST), or None.

    If two festivals overlap (e.g. Diwali + Karwa Chauth in 2026 both fall
    on Nov 11), the first one in dict order wins. For v0 this is acceptable
    — the boost map for either festival surfaces similar places.
    """
    if when is None:
        when = datetime.now(IST)
    else:
        when = when.astimezone(IST)

    today = when.date()
    for festival, (start, end) in FESTIVAL_WINDOWS_2026.items():
        if start <= today <= end:
            return festival
    return None


def festival_boost_for_doc(
    festival_key: str | None,
    doc_attrs: dict | None,
) -> float:
    """Return the boost amount this doc gets given the active/queried festival.

    Returns 0.0 if no festival is active or doc doesn't match festival's
    attribute criteria.
    """
    if not festival_key or not doc_attrs:
        return 0.0

    bmap = FESTIVAL_BOOST_MAP.get(festival_key)
    if not bmap:
        return 0.0

    boost: float = float(bmap.get("boost", 0.0))  # type: ignore[arg-type]
    if boost <= 0:
        return 0.0

    matched = False

    # Check specialty cuisine
    specialty_list = bmap.get("specialty") or []
    if isinstance(specialty_list, list):
        doc_specialty = doc_attrs.get("specialty_cuisine")
        if doc_specialty in specialty_list:
            matched = True

    # Check dish overlap
    dishes_list = bmap.get("dishes") or []
    if isinstance(dishes_list, list):
        doc_dishes = set(doc_attrs.get("signature_dishes") or [])
        if doc_dishes & set(dishes_list):
            matched = True

    # Check dietary overlap
    dietary_list = bmap.get("dietary") or []
    if isinstance(dietary_list, list):
        doc_dietary = set(doc_attrs.get("dietary_nuance") or [])
        if doc_dietary & set(dietary_list):
            matched = True

    # Check activities (IPL → sports_screening)
    activities_list = bmap.get("activities") or []
    if isinstance(activities_list, list):
        doc_acts = set(doc_attrs.get("activities") or [])
        if doc_acts & set(activities_list):
            matched = True

    return boost if matched else 0.0
