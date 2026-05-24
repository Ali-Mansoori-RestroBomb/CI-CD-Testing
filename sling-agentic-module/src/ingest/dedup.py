"""Cross-source dedup: group same restaurant across OSM/Google/Zomato/Swiggy.

Match heuristic: name similarity (rapidfuzz token_set_ratio >= 80)
AND geo distance < 150m. Both must hold.
"""
import math
from typing import Iterable
from datetime import datetime
from rapidfuzz import fuzz
from src.ingest.schemas import IngestedRestaurant

EARTH_R_M = 6_371_000


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2 * EARTH_R_M * math.asin(math.sqrt(a))


def _is_match(a: IngestedRestaurant, b: IngestedRestaurant) -> bool:
    if haversine_m(a.lat, a.lng, b.lat, b.lng) > 150:
        return False
    if fuzz.token_set_ratio(a.name.lower(), b.name.lower()) < 80:
        return False
    return True


def find_matches(records: Iterable[IngestedRestaurant]) -> list[list[IngestedRestaurant]]:
    records = list(records)
    groups: list[list[IngestedRestaurant]] = []
    used = [False] * len(records)
    for i, r in enumerate(records):
        if used[i]:
            continue
        group = [r]; used[i] = True
        for j in range(i+1, len(records)):
            if used[j]:
                continue
            if any(_is_match(g, records[j]) for g in group):
                group.append(records[j]); used[j] = True
        groups.append(group)
    return groups


def merge_records(group: list[IngestedRestaurant]) -> dict:
    """Merge a group of matched IngestedRestaurants into a single Mongo doc shape."""
    primary = max(group, key=lambda r: len(r.name))
    now = datetime.utcnow()

    sources = {}
    for r in group:
        entry = {"fetchedAt": now}
        if r.source == "osm":
            entry["id"] = r.source_id
        else:
            entry["rating"] = r.rating
            entry["reviewCount"] = r.review_count
            if r.source == "google":
                entry["placeId"] = r.source_id
            elif r.source == "zomato":
                entry["url"] = r.raw.get("url", "")
                entry["facets"] = r.raw.get("facets", {})
            elif r.source == "swiggy":
                entry["url"] = r.raw.get("url", "")
        sources[r.source] = entry

    cuisines = sorted({c for r in group for c in r.cuisines})
    dietary = sorted({d for r in group for d in r.dietary})

    return {
        "finderSlug": primary.finder_slug,
        "name": primary.name,
        "area": primary.area,
        "subArea": primary.sub_area,
        "city": primary.city,
        "geo": primary.geo,
        "cuisines": cuisines,
        "priceBand": primary.price_band,
        "perHeadInr": primary.per_head_inr,
        "dietary": dietary,
        "sources": sources,
        "status": "active",
        "createdAt": now,
        "updatedAt": now
    }
