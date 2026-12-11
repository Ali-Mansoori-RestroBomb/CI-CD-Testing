"""Cross-source dedup: group same restaurant across Google / Zomato / Instagram.

Primary heuristic: name similarity (rapidfuzz token_set_ratio >= 80) AND
geo distance < 150m. Both must hold.

Geo-fallback (added 2026-05-28): Zomato listing pages don't embed coords
in their JSON-LD, so Zomato records arrive with lat=0/lng=0. The haversine
check from (0,0) to any Mumbai coord is thousands of km → would never
dedup. When EITHER side has coords at (0,0) we fall back to name +
same-area matching (token_set_ratio >= 85 + identical normalized area).
This keeps Zomato records merging cleanly with Google docs the scrape
landed earlier without weakening dedup for properly-geocoded pairs.
"""
import math
import re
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


def _has_real_coords(r: IngestedRestaurant) -> bool:
    """True when both lat and lng are non-zero. Zomato JSON-LD parser
    returns (0, 0) when the listing page lacks geo — we use this to gate
    the haversine vs name+area fallback."""
    return bool(r.lat) and bool(r.lng) and not (r.lat == 0.0 and r.lng == 0.0)


def _norm_area(s: str | None) -> str:
    """Lowercase + strip punctuation/spaces for area equality checks.
    Bandra-West / bandra west / Bandra,West all normalise to 'bandrawest'."""
    if not s:
        return ""
    return re.sub(r"[^a-z0-9]", "", s.lower())


def _is_match(a: IngestedRestaurant, b: IngestedRestaurant) -> bool:
    # Geo-fallback path: when EITHER side lacks real coords, fall back to
    # name + same-area matching with a stricter name threshold.
    if not (_has_real_coords(a) and _has_real_coords(b)):
        area_a = _norm_area(a.area)
        area_b = _norm_area(b.area)
        # Require non-empty equal area + tighter name similarity. Without
        # geo we can't rely on proximity to disambiguate two places that
        # share a name across town, so the area match has to carry that
        # weight.
        if not area_a or area_a != area_b:
            return False
        return fuzz.token_set_ratio(a.name.lower(), b.name.lower()) >= 85

    # Normal path: both have real coords → 150m haversine + 80 name match.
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
        raw = r.raw or {}
        if r.source == "osm":
            entry["id"] = r.source_id
        else:
            entry["rating"] = r.rating
            entry["reviewCount"] = r.review_count
            if r.source == "google":
                entry["placeId"] = r.source_id
                # Persist rich gosom fields for downstream LLM enrichment + UI display.
                entry["description"] = raw.get("description") or ""
                entry["categories"] = raw.get("categories") or []
                entry["priceRange"] = raw.get("price_range") or ""
                entry["phone"] = raw.get("phone") or ""
                entry["website"] = raw.get("web_site") or ""
                entry["address"] = raw.get("address") or ""
                from src.ingest.review_sample import diverse_review_sample
                # Diverse, deep review sample (keeps critical 1-2 star reviews) — Stage A.
                reviews_raw = raw.get("user_reviews_extended") or raw.get("user_reviews") or []
                entry["reviews"] = diverse_review_sample(reviews_raw, k=60)
                # 1-5 star histogram over ALL reviews — the fake-resistance signal.
                hist = raw.get("reviews_per_rating")
                if isinstance(hist, dict) and hist:
                    entry["reviewHistogram"] = {str(k): int(v) for k, v in hist.items() if str(v).isdigit()}
                # Popular-times structure is small enough to keep whole — used
                # for occasion-fit scoring later.
                entry["popularTimes"] = raw.get("popular_times") or {}
                # Top 5 photo URLs only.
                images_raw = raw.get("images") or []
                entry["photoUrls"] = [
                    img.get("image") for img in images_raw[:5] if img.get("image")
                ]
                entry["openHours"] = raw.get("open_hours") or {}
                # Ground-truth attributes: keep the verbatim `about` list (for
                # future re-parse) AND the parsed clean fields. These live under
                # sources.google.* — distinct from the top-level enrichment
                # `attributes` (LLM vibe fields), which merge_records never sets.
                from src.ingest.about_parser import parse_about
                about = raw.get("about") or []
                entry["about"] = about
                entry["attributes"] = parse_about(about)
                entry["completeAddress"] = raw.get("complete_address") or {}
                oo = raw.get("order_online") or []
                entry["orderOnline"] = [x.get("link") for x in oo if isinstance(x, dict) and x.get("link")] if isinstance(oo, list) else []
                rs = raw.get("reservations") or []
                entry["reservationLinks"] = [x.get("link") for x in rs if isinstance(x, dict) and x.get("link")] if isinstance(rs, list) else []
                m = raw.get("menu") or {}
                entry["menuLink"] = (m.get("link") if isinstance(m, dict) else (m if isinstance(m, str) else "")) or ""
                # Maps place URL + CID — captured so future fast URL-direct
                # re-scrapes can feed gosom the place URL directly.
                entry["url"] = raw.get("link") or ""
                entry["cid"] = raw.get("cid") or ""
            elif r.source == "zomato":
                entry["url"] = raw.get("url", "")
                entry["facets"] = raw.get("facets", {})
            elif r.source == "swiggy":
                entry["url"] = raw.get("url", "")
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
        # Reviews live under sources.google.reviews (where enrichment reads them);
        # only the small histogram is hoisted to the top level — it's the
        # fake-resistance signal scoring reads and the marker the deep-rescrape
        # runner targets (docs without reviewHistogram = shallow).
        "reviewHistogram": (sources.get("google") or {}).get("reviewHistogram", {}),
        "status": "active",
        "createdAt": now,
        "updatedAt": now
    }
