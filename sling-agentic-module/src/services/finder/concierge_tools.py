"""Read-only finder tools for the AI Concierge. Each returns (compact_summary,
full_payload): the summary goes to the LLM (small), the full payload is streamed
to the UI as a card."""
from typing import Optional

from src.models.finder import RecommendRequest, Context
from src.services.finder.orchestrator import recommend
from src.services.finder.restaurant_detail import get_restaurant


def _summarize(full: dict) -> dict:
    pick = full.get("pick")
    def slim(r):
        if not r:
            return None
        return {"slug": r.get("slug"), "name": r.get("name"), "area": r.get("area"),
                "cuisines": r.get("cuisines"), "priceBand": r.get("priceBand"),
                "perHeadInr": r.get("perHeadInr"), "rating": r.get("rating")}
    return {
        "pick": slim(pick),
        "backups": [slim(b) for b in (full.get("backups") or [])[:2]],
        "confidence": full.get("confidence"),
        "relaxed": full.get("relaxed") or [],
        "no_match": bool(full.get("no_match")),
    }


async def find_restaurants(
    query: str, device_id: str, sessionId: Optional[str] = None,
    area: Optional[str] = None, lat: Optional[float] = None,
    lng: Optional[float] = None, budget_max: Optional[int] = None,
) -> tuple[dict, dict]:
    """Search restaurants. Returns (llm_summary, full_response)."""
    ctx = Context(area=area, lat=lat, lng=lng)
    raw = query if not budget_max else f"{query} under {budget_max}"
    req = RecommendRequest(rawQuery=raw, context=ctx, sessionId=sessionId)
    resp = await recommend(req, device_id)
    full = resp.model_dump(exclude_none=True)
    return _summarize(full), full


async def restaurant_details(slug: str) -> tuple[dict, dict]:
    """Detail for one restaurant by slug. Returns (llm_summary, full_doc|None)."""
    doc = await get_restaurant(slug)
    if not doc:
        return {"found": False}, None
    g = (doc.get("sources") or {}).get("google") or {}
    attrs = doc.get("attributes") or {}
    summary = {
        "found": True, "name": doc.get("name"), "area": doc.get("area"),
        "cuisines": doc.get("cuisines"), "priceBand": doc.get("priceBand"),
        "rating": g.get("rating"), "reviewCount": g.get("reviewCount"),
        "ambience": attrs.get("ambience"), "bar": attrs.get("bar"),
        "openHours": g.get("openHours"),
    }
    return summary, doc
