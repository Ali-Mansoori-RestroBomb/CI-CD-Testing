"""Swiggy Dineout / delivery listing scraper.

Swiggy's public dapi endpoints return JSON that includes restaurant
metadata. ToS-gray. See spec §9 risk acknowledgement.
"""
from typing import Iterator
from src.ingest.schemas import IngestedRestaurant


def parse_listing_json(payload: dict) -> Iterator[IngestedRestaurant]:
    for card_wrapper in _walk_cards(payload):
        info = _extract_info(card_wrapper)
        if not info:
            continue
        name = info.get("name")
        coords = info.get("latLong", "")
        if not (name and coords):
            continue
        try:
            lat_s, lng_s = coords.split(",")
            lat, lng = float(lat_s), float(lng_s)
        except ValueError:
            continue
        rid = str(info.get("id") or "")
        if not rid:
            continue

        rating = info.get("avgRating")
        try:
            rating = float(rating) if rating not in (None, "") else None
        except (TypeError, ValueError):
            rating = None

        rc = _parse_rating_count(info.get("totalRatingsString") or "")

        cuisines = info.get("cuisines") or []
        if isinstance(cuisines, str):
            cuisines = [c.strip() for c in cuisines.split(",") if c.strip()]

        yield IngestedRestaurant(
            name=name,
            area=info.get("areaName") or info.get("locality") or "Unknown",
            city="mumbai",
            lat=lat, lng=lng,
            cuisines=cuisines,
            rating=rating,
            review_count=rc,
            source="swiggy",
            source_id=rid,
            raw={"url": f"https://www.swiggy.com/restaurants/{rid}"}
        )


def _extract_info(card_wrapper: dict) -> dict:
    """Navigate {'card': {'card': {'info': {...}}}} or shallower shapes."""
    node = card_wrapper.get("card") or {}
    while isinstance(node, dict):
        if "info" in node and isinstance(node["info"], dict):
            return node["info"]
        node = node.get("card") or {}
    return {}


def _walk_cards(node):
    """Recursively yield dicts that have a 'card' key.

    Once we find a node with a 'card' key we yield it and stop recursing
    into its 'card' sub-tree (the caller's _extract_info will navigate
    the nested card → card → info chain). We continue recursing into all
    other values (e.g. the top-level 'data.cards' list).
    """
    if isinstance(node, dict):
        if "card" in node:
            yield node
            # Recurse into all non-'card' values only, to avoid
            # double-yielding nested {'card': {'card': {'info': ...}}} wrappers.
            for k, v in node.items():
                if k != "card":
                    yield from _walk_cards(v)
        else:
            for v in node.values():
                yield from _walk_cards(v)
    elif isinstance(node, list):
        for v in node:
            yield from _walk_cards(v)


def _parse_rating_count(s: str) -> int | None:
    """Parse '10K+ ratings' → 10000, '5421 ratings' → 5421, '' → None."""
    s = s.strip().lower().split()[0] if s.strip() else ""
    if not s:
        return None
    s = s.rstrip("+")
    try:
        if s.endswith("k"):
            return int(float(s[:-1]) * 1000)
        if s.endswith("m"):
            return int(float(s[:-1]) * 1_000_000)
        return int(s)
    except ValueError:
        return None
