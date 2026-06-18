"""Geo nearest-first retrieval from a coordinate anchor. Hard constraints only;
NEVER an area-string filter."""
from src.services.finder.engine.types import Candidate


def _hard_filter(intent) -> dict:
    f = {}
    ands = []
    if intent.dietary:
        # match docs whose dietary tags include ALL requested (veg/jain/...)
        ands.append({"dietary": {"$all": [d.lower() for d in intent.dietary]}})
    if intent.budget_max_inr:
        ands.append({"$or": [{"perHeadInr": {"$lte": int(intent.budget_max_inr * 1.2)}},
                             {"perHeadInr": None}]})
    if intent.open_now or intent.open_after:
        ands.append({"$or": [{"google.openNow": True}, {"openNow": True}]})  # best-effort open signal
    if ands:
        f["$and"] = ands
    return f


async def retrieve(db, anchor, intent, radius_km) -> list[Candidate]:
    pipeline = [
        {"$geoNear": {
            "near": {"type": "Point", "coordinates": [anchor.lng, anchor.lat]},
            "distanceField": "_dist_m",
            "maxDistance": float(radius_km) * 1000.0,
            "spherical": True,
            "query": _hard_filter(intent),
        }},
        {"$limit": 200},
    ]
    out = []
    async for d in db.finderrestaurants.aggregate(pipeline):
        out.append(Candidate(doc=d, distance_km=round((d.get("_dist_m") or 0.0) / 1000.0, 3)))
    return out
