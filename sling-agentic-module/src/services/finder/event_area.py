"""Server-side area derivation + coordinate rejection for finder events.
We NEVER store precise lat/lng — a coarse locality slug only (privacy + the
'defensible' rule: area is server-derived, not client-asserted)."""
import re

_COORD_KEYS = {"lat", "lng", "latitude", "longitude", "coords", "coordinates", "geo"}

def strip_coords(props: dict | None) -> dict:
    if not isinstance(props, dict):
        return {}
    return {k: v for k, v in props.items() if k.lower() not in _COORD_KEYS}

def coarse_area(area: str | None) -> str | None:
    if not area:
        return None
    return re.sub(r"[^a-z0-9]+", "_", area.strip().lower()).strip("_") or None

async def area_for_restaurant(restaurant_id: str | None) -> str | None:
    if not restaurant_id:
        return None
    from src.services.finder.orchestrator import _db
    doc = await _db().finderrestaurants.find_one(
        {"finderSlug": restaurant_id}, {"area": 1, "subArea": 1})
    if not doc:
        return None
    return coarse_area(doc.get("subArea") or doc.get("area"))
