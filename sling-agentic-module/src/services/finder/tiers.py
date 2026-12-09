"""Honest geo tiers (spec §3.5/§5.2): here (<=2km) -> nearby (<=8km) -> trip.
Hero comes from the highest non-empty tier; tiers never merge silently.
Unknown distance can never claim to be 'here'.

Distance source: each scored candidate carries `doc["_score"]["distance_km"]`
set by scoring.score_one()'s _distance_factor call. When the query had no GPS
coords, distance_km is None — those candidates land in `trip` (unknown distance).
For AREA-NAMED queries (no GPS) the orchestrator first calls
fill_distances_from_centroid(): the pool is area-filtered, so its own centre of
mass stands in for the diner's position and here/nearby/trip stay meaningful.
"""
from __future__ import annotations

HERE_KM = 2.0
NEARBY_KM = 8.0
THIN_BELOW = 3   # hero tier is "thin" when fewer than this many local candidates


def build_tiers(
    candidates: list[dict],
    here_km: float = HERE_KM,
    nearby_km: float = NEARBY_KM,
    unknown_to: str = "trip",
    key: str = "distance_km",
) -> dict:
    """Split scored candidates into geo tiers.

    Args:
        candidates: list of scored docs (each must have a "_score" dict;
                    "_score.distance_km" may be None when GPS was absent).
        here_km:    maximum km to qualify as "here" (default 2.0).
        nearby_km:  maximum km to qualify as "nearby" (default 8.0).

    Returns a dict:
        {
          "here":           list of candidates within here_km,
          "nearby":         list of candidates within nearby_km (but >here_km),
          "trip":           list of candidates beyond nearby_km OR with unknown distance,
          "hero_tier":      "here" | "nearby" | "trip",
          "thin":           True when len(here + nearby) < THIN_BELOW,
          "widen_available": True when thin AND trip has any candidates,
        }

    Key invariants (spec §3.5):
    - Unknown distance NEVER claims "here".
    - unknown_to: where unknown-distance docs land. "trip" (default — right
      for GPS pools: an unlocatable doc can't claim to be near the diner) or
      "nearby" (for AREA-FILTERED pools: every doc IS in the named area, so
      unknown coords mean "in-area, can't place precisely" — not "far").
    - hero_tier = highest non-empty tier (here > nearby > trip).
    - Tiers never merge silently.
    """
    here: list[dict] = []
    nearby: list[dict] = []
    trip: list[dict] = []

    for c in candidates:
        d = (c.get("_score") or {}).get(key)
        if d is not None and d <= here_km:
            here.append(c)
        elif d is not None and d <= nearby_km:
            nearby.append(c)
        elif d is None and unknown_to == "nearby":
            nearby.append(c)
        else:
            # unknown distance (GPS pools) OR > nearby_km → trip
            trip.append(c)

    if here:
        hero_tier = "here"
    elif nearby:
        hero_tier = "nearby"
    else:
        hero_tier = "trip"

    local = here + nearby
    thin = len(local) < THIN_BELOW
    widen_available = thin and bool(trip)

    return {
        "here": here,
        "nearby": nearby,
        "trip": trip,
        "hero_tier": hero_tier,
        "thin": thin,
        "widen_available": widen_available,
    }


def serve_from_tiers(
    tiers_result: dict,
    min_hero_size: int = 5,
) -> tuple[list[dict], str]:
    """Choose the serve list and tier label from the tier result.

    Returns:
        (serve_list, hero_tier_name)

    Spec: the served list = hero tier (top-scored first), filled from the
    next tier ONLY if hero tier has <min_hero_size. Fills NEVER come from
    `trip` — only from `nearby` when hero is `here` (both are "local").
    When hero_tier is "trip" (no local results), all come from trip.

    The returned list is already ordered by score (highest first) within
    each tier — callers should have pre-sorted candidates before building tiers.
    """
    hero_tier = tiers_result["hero_tier"]
    here = tiers_result["here"]
    nearby = tiers_result["nearby"]
    trip = tiers_result["trip"]

    if hero_tier == "here":
        serve = list(here)
        # Fill from nearby (also local) if hero tier is thin
        if len(serve) < min_hero_size:
            needed = min_hero_size - len(serve)
            serve = serve + nearby[:needed]
        # NEVER fill from trip
    elif hero_tier == "nearby":
        serve = list(nearby)
        # No fill from trip
    else:
        serve = list(trip)

    return serve, hero_tier


def pool_centroid(candidates: list[dict]) -> tuple[float, float] | None:
    """Mean (lat, lng) of the candidates' own coords (GeoJSON [lng, lat];
    0.0 coords mean unknown and are skipped). An area-filtered pool's centre
    of mass IS the named area's centroid — no gazetteer needed."""
    pts: list[tuple[float, float]] = []
    for c in candidates:
        geo = c.get("geo") or {}
        xy = geo.get("coordinates") if isinstance(geo, dict) else None
        if xy and len(xy) == 2 and xy[0] and xy[1]:
            pts.append((xy[1], xy[0]))  # GeoJSON is [lng, lat]
    if not pts:
        return None
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def fill_distances_from_centroid(candidates: list[dict]) -> None:
    """For candidates whose _score.distance_km is None (area-named query, no
    GPS), derive distance from the pool centroid in place so the tier split
    stays honest. Candidates with unknown coords keep None (→ trip)."""
    cen = pool_centroid(candidates)
    if not cen:
        return
    from src.services.finder.scoring import _haversine_km
    for c in candidates:
        sc = c.get("_score")
        if sc is None or sc.get("distance_km") is not None:
            continue
        geo = c.get("geo") or {}
        xy = geo.get("coordinates") if isinstance(geo, dict) else None
        if not xy or len(xy) != 2 or not xy[0] or not xy[1]:
            continue
        sc["distance_km"] = _haversine_km(cen[0], cen[1], xy[1], xy[0])


def fill_tier_distances(candidates: list[dict], key: str = "tier_distance_km") -> None:
    """Tier-frame distances for NAMED-AREA queries: when the diner names an
    area, tiers must be relative to THAT area (their chosen reference), not
    their GPS — otherwise 'sushi in Bhayandar West' asked from across town
    labels every honest local result 'worth the trip'. Computed from the
    area-filtered pool's own centroid into a SEPARATE key so the card-facing
    GPS distance (_score.distance_km) is untouched."""
    cen = pool_centroid(candidates)
    if not cen:
        return
    from src.services.finder.scoring import _haversine_km
    for c in candidates:
        sc = c.get("_score")
        if sc is None:
            continue
        geo = c.get("geo") or {}
        xy = geo.get("coordinates") if isinstance(geo, dict) else None
        if not xy or len(xy) != 2 or not xy[0] or not xy[1]:
            sc.setdefault(key, None)
            continue
        sc[key] = _haversine_km(cen[0], cen[1], xy[1], xy[0])
