"""End-to-end /finder/recommend orchestration."""
import logging
import os

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.models.finder import (
    RecommendRequest, RecommendResponse, RestaurantOut, StructuredQuery,
)
from src.services.finder.catalog import loosen_and_retry
from src.services.finder.explainer import explain
from src.services.finder.query_understanding import understand
from src.services.finder.scoring import score_candidates

log = logging.getLogger("finder.orchestrator")

_mongo_client: AsyncIOMotorClient | None = None


def _db():
    global _mongo_client
    if _mongo_client is None:
        uri = (
            os.environ.get("MONGODB_URI")
            or os.environ.get("MONGO_URL", "mongodb://localhost:27017/restrobomb")
        )
        _mongo_client = AsyncIOMotorClient(uri, tlsCAFile=certifi.where())
    return _mongo_client.get_default_database()


def _to_out(doc: dict) -> RestaurantOut:
    g = (doc.get("sources") or {}).get("google") or {}
    photo_urls = g.get("photoUrls") or []
    return RestaurantOut(
        slug=doc["finderSlug"],
        name=doc["name"],
        area=doc.get("area", ""),
        cuisines=doc.get("cuisines", []),
        priceBand=doc["priceBand"],
        perHeadInr=doc.get("perHeadInr"),
        rating=g.get("rating"),
        reviewCount=g.get("reviewCount"),
        photoUrl=photo_urls[0] if photo_urls else None,
    )


async def _ensure_user_row(device_id: str) -> str:
    """Get or create the Supabase user row for this device. Returns user_id."""
    from supabase import create_client
    sb_url = os.environ.get("SUPABASE_URL")
    sb_key = os.environ.get("SUPABASE_SERVICE_KEY")
    if not (sb_url and sb_key):
        return device_id  # no-supabase fallback: use device_id as the synthetic key
    sb = create_client(sb_url, sb_key)
    sel = sb.table("finder_users").select("id").eq("device_id", device_id).limit(1).execute()
    if sel.data:
        return sel.data[0]["id"]
    ins = sb.table("finder_users").insert({"device_id": device_id}).execute()
    return ins.data[0]["id"]


async def _log_recommendation(
    device_id: str,
    q: StructuredQuery,
    candidates: list[dict],
    pick_slug: str,
    backup_slugs: list[str],
    scores: dict,
    confidence: str,
) -> int:
    """Write the recommendation event to finder_recommendation_log. Returns recId."""
    from supabase import create_client
    sb_url = os.environ.get("SUPABASE_URL")
    sb_key = os.environ.get("SUPABASE_SERVICE_KEY")
    if not (sb_url and sb_key):
        log.warning("supabase creds missing — skipping recommendation log")
        return 0
    # Wrap the whole Supabase round-trip — RLS / schema-cache / network blips
    # must not 500 the recommend endpoint. The recommendation itself is the
    # contract; the log is best-effort observability.
    try:
        user_id = await _ensure_user_row(device_id)
        sb = create_client(sb_url, sb_key)
        res = sb.table("finder_recommendation_log").insert({
            "user_id": user_id,
            "query_struct": q.model_dump(),
            "language": q.language,
            "raw_query": q.raw,
            "candidate_ids": [c["finderSlug"] for c in candidates],
            "chosen_id": pick_slug,
            "backup_ids": backup_slugs,
            "scores": scores,
            "confidence": confidence,
        }).execute()
        return res.data[0]["id"] if res.data else 0
    except Exception as e:
        log.warning("recommendation log write failed (%s) — returning recId=0", e)
        return 0


async def recommend(req: RecommendRequest, device_id: str) -> RecommendResponse:
    q = understand(req.rawQuery)
    if not q.area and req.context.area:
        q = q.model_copy(update={"area": req.context.area})

    db = _db()
    docs, base_conf = await loosen_and_retry(db, q, limit=100)
    if not docs:
        raise ValueError("no candidates even after loosening")

    ranked = score_candidates(docs, q)
    pick = ranked[0]
    backups = ranked[1:3]
    why = explain(pick, q)

    scores_summary = {r["finderSlug"]: r["_score"] for r in ranked[:10]}
    rec_id = await _log_recommendation(
        device_id,
        q,
        ranked,
        pick["finderSlug"],
        [b["finderSlug"] for b in backups],
        scores_summary,
        base_conf,
    )

    return RecommendResponse(
        pick=_to_out(pick),
        backups=[_to_out(b) for b in backups],
        why=why,
        confidence=base_conf,  # type: ignore[arg-type]
        query_struct=q,
        recId=rec_id,
    )
