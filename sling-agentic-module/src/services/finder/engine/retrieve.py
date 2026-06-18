"""Geo nearest-first retrieval from a coordinate anchor. Hard constraints +
(when the diner named a cuisine/dish) a category match pushed INTO the geo query,
so $geoNear returns the nearest MATCHING places — not the nearest of anything,
which in dense areas excludes a slightly-farther relevant spot before the gate.
NEVER an area-string filter."""
import re
from src.services.finder.engine.types import Candidate


def _category_clause(intent) -> dict | None:
    """When the intent carries cuisine/dish categories (grounded to the catalog's
    real cuisine strings), match them on `cuisines` so retrieval is category-aware.
    None for pure-vibe / pure-discovery (the rank gate handles those)."""
    cats = [c for c in (intent.categories or []) if c]
    if not cats:
        return None
    rx = "|".join(re.escape(c) for c in cats)
    return {"cuisines": {"$regex": rx, "$options": "i"}}


def _hard_filter(intent) -> dict:
    f = {}
    ands = []
    if intent.dietary:
        # match docs whose dietary tags include ALL requested (veg/jain/...)
        ands.append({"dietary": {"$all": [d.lower() for d in intent.dietary]}})
    if intent.budget_max_inr:
        ands.append({"$or": [{"perHeadInr": {"$lte": int(intent.budget_max_inr * 1.2)}},
                             {"perHeadInr": None}]})
    # NOTE: open_now/open_after are intentionally NOT filtered — the catalog has no
    # openNow/openHours data (0/33k docs), so filtering would exclude everything.
    # Treat "open now" as pure-discovery (show nearest); we can't verify live hours.
    if ands:
        f["$and"] = ands
    return f


async def retrieve(db, anchor, intent, radius_km) -> list[Candidate]:
    query = _hard_filter(intent)
    cat = _category_clause(intent)
    if cat:
        # AND the category match into the geo query so $geoNear returns the nearest
        # MATCHING places (the dense-area fix — the 200-cap on nearest-anything
        # otherwise excludes a relevant spot 1-2km out behind 200 closer non-matches).
        if "$and" in query:
            query["$and"].append(cat)
        else:
            query = {**query, **cat}
    pipeline = [
        {"$geoNear": {
            "near": {"type": "Point", "coordinates": [anchor.lng, anchor.lat]},
            "distanceField": "_dist_m",
            "maxDistance": float(radius_km) * 1000.0,
            "spherical": True,
            "query": query,
        }},
        {"$limit": 200},
    ]
    out = []
    async for d in db.finderrestaurants.aggregate(pipeline):
        out.append(Candidate(doc=d, distance_km=round((d.get("_dist_m") or 0.0) / 1000.0, 3)))
    return out
