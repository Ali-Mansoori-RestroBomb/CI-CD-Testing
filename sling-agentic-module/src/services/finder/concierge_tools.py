"""Read-only finder tools for the AI Concierge. Each returns (compact_summary,
full_payload): the summary goes to the LLM (small), the full payload is streamed
to the UI as a card."""
from typing import Optional

from src.models.finder import RecommendRequest, Context
from src.services.finder.orchestrator import recommend
from src.services.finder.restaurant_detail import get_restaurant
from src.services.finder.response_utils import public_recommend_dict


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
    open_now: bool = False, result_band: int = 0, rotate_seed: int = 0,
    dietary: Optional[list] = None, avoid_allergens: Optional[list] = None,
    exclude_slugs: Optional[list] = None, widen: bool = False,
) -> tuple[dict, dict]:
    """Search restaurants. Returns (llm_summary, full_response).

    exclude_slugs: places already shown this session — filtered out so repeated
    queries surface NEW places (kills the 'same hotels every combination' effect).
    widen: trip-tier — relax the geo cap (~25km) so a 'widen the search' tap finds
    matches beyond the immediate locale when nothing nearby fit."""
    ctx = Context(area=area, lat=lat, lng=lng)
    raw = query if not budget_max else f"{query} under {budget_max}"
    if open_now:
        raw = f"{raw} open now"   # parser maps this to must_be_open_now -> is_open_at filter
    req = RecommendRequest(
        rawQuery=raw, context=ctx, sessionId=sessionId,
        resultBand=result_band, rotateSeed=rotate_seed,
        dietary=dietary or [], avoidAllergens=avoid_allergens or [],
        excludeSlugs=list(dict.fromkeys(exclude_slugs or []))[:30],
        widen=1 if widen else 0,
    )
    resp = await recommend(req, device_id)
    full = public_recommend_dict(resp)
    return _summarize(full), full


async def restaurant_details(slug: str) -> tuple[dict, dict]:
    """Detail for one restaurant by slug. Returns (llm_summary, full_doc|None)."""
    doc = await get_restaurant(slug)
    if not doc:
        return {"found": False}, None
    # A4 whitelist moved google fields to doc["google"] (top-level).
    # Fall back to doc["sources"]["google"] for pre-migration docs.
    g = doc.get("google") or (doc.get("sources") or {}).get("google") or {}
    attrs = doc.get("attributes") or {}
    dishes = [d for d in (attrs.get("signature_dishes") or []) if isinstance(d, str) and d.strip()][:3]
    audience = " ".join(str(a).lower() for a in (attrs.get("audience") or []))
    occasions = " ".join(str(o).lower() for o in (attrs.get("indian_occasions") or []))
    kid_friendly = ("kid" in audience or "family" in audience or "families" in audience
                    or "kids_birthday" in occasions or "family" in occasions)
    summary = {
        "found": True, "name": doc.get("name"), "area": doc.get("area"),
        "cuisines": doc.get("cuisines"), "priceBand": doc.get("priceBand"),
        "perHeadInr": doc.get("perHeadInr"),
        "rating": g.get("rating"), "reviewCount": g.get("reviewCount"),
        "ambience": attrs.get("ambience"), "bar": attrs.get("bar"),
        "openHours": g.get("openHours"),
        "signatureDishes": dishes,
        "specialty": attrs.get("specialty_cuisine"),
        "group_friendly": bool(attrs.get("group_friendly")),
        "kid_friendly": bool(kid_friendly),
    }
    return summary, doc
