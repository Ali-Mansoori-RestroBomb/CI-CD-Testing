"""Resolve a LocationFrame + GPS into a coordinate SearchAnchor. Area tags never
filter — only coordinates. Returns None when we cannot anchor and must ask."""
import logging
from src.services.finder.engine.types import LocationFrame, SearchAnchor

log = logging.getLogger(__name__)
HERE_START_KM, HERE_MAX_KM = 1.5, 7.0
THERE_START_KM, THERE_MAX_KM = 1.5, 12.0
LANDMARK_START_KM, LANDMARK_MAX_KM = 1.0, 4.0


async def _default_geocode(name: str):
    """Area/landmark name -> coords via catalog centroid. Best-effort."""
    try:
        latlng = await _centroid_from_catalog(name)
        return latlng
    except Exception as e:  # noqa: BLE001
        log.warning("geocode failed for %r: %s", name, e)
        return None


async def _centroid_from_catalog(name: str):
    """Median geo of places loosely matching the name (data-derived, no hand map)."""
    from src.services.finder.coverage import _db
    rx = {"$regex": name, "$options": "i"}
    cur = _db().finderrestaurants.find(
        {"$or": [{"area": rx}, {"subArea": rx}, {"name": rx}]},
        {"geo": 1}).limit(200)
    lats, lngs = [], []
    async for d in cur:
        c = (d.get("geo") or {}).get("coordinates") or [None, None]
        if c[0] is not None and c[1] is not None:
            lngs.append(c[0]); lats.append(c[1])
    if not lats:
        return None
    lats.sort(); lngs.sort()
    mid = len(lats) // 2
    return (lats[mid], lngs[mid])   # median (robust to outliers)


async def resolve_anchor(frame: LocationFrame, gps, *, geocode=None) -> SearchAnchor | None:
    geocode = geocode or _default_geocode
    glat, glng = gps if gps else (None, None)

    # A named place ALWAYS means "there" — the brain sometimes leaves mode='here' while
    # still extracting place_name ('cozy spot in bandra'); honour the named place.
    if frame.mode in ("here", "unspecified") and not frame.place_name:
        if glat is not None and glng is not None:
            return SearchAnchor(glat, glng, "here", HERE_START_KM, HERE_MAX_KM, label="near you")
        return None  # no GPS -> caller asks for an area

    # there (or here-with-a-named-place)
    if frame.place_name:
        coords = await geocode(frame.place_name)
        if coords:
            if frame.place_kind == "landmark":
                start, mx = LANDMARK_START_KM, LANDMARK_MAX_KM
            else:
                start, mx = THERE_START_KM, THERE_MAX_KM
            return SearchAnchor(coords[0], coords[1], "there", start, mx, label=frame.place_name)
    # unresolved named place
    if glat is not None and glng is not None:
        return SearchAnchor(glat, glng, "here", HERE_START_KM, HERE_MAX_KM, label="near you")
    return None
