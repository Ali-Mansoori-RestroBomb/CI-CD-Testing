"""End-to-end /finder/recommend orchestration.

v2 (2026-05-28): after scoring, checks the confidence floor. If the top
pick can't clear the floor in strict-mode queries, the response flips to
a no_match shape (pick=null, no_match payload, alternatives list) so the
PWA can render an honest empty state instead of a misleading default.
"""
import logging
import os

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.models.finder import (
    NoMatchPayload, RecommendRequest, RecommendResponse, RestaurantOut,
    StructuredQuery,
)
from src.services.finder.catalog import loosen_and_retry
from src.services.finder.confidence import explain_no_match, has_acceptable_match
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
    pick_slug: str | None,
    backup_slugs: list[str],
    scores: dict,
    confidence: str,
    no_match: bool = False,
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
        payload = {
            "user_id": user_id,
            "query_struct": q.model_dump(),
            "language": q.language,
            "raw_query": q.raw,
            "candidate_ids": [c["finderSlug"] for c in candidates],
            "chosen_id": pick_slug,
            "backup_ids": backup_slugs,
            "scores": scores,
            "confidence": confidence,
        }
        # Best-effort — only attach the no_match flag if the column exists
        # (older Supabase deployments won't have it; the insert just ignores
        # unknown keys when schema-cache is fresh, otherwise errors are caught).
        if no_match:
            payload["no_match"] = True
        res = sb.table("finder_recommendation_log").insert(payload).execute()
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
        # Empty candidate pool — data-coverage gap in this area (e.g. Borivali has
        # 1 doc, BKC has 2). Don't crash with a 5xx; return the same honest
        # no_match shape the confidence floor uses. The PWA renders this cleanly.
        no_match = explain_no_match(q)
        rec_id = await _log_recommendation(
            device_id, q, [], None, [], {}, "no_match", no_match=True,
        )
        return RecommendResponse(
            pick=None,
            backups=[],
            why="",
            confidence="no_match",  # type: ignore[arg-type]
            query_struct=q,
            recId=rec_id,
            no_match=NoMatchPayload(**no_match),
            alternatives=[],
        )

    ranked = score_candidates(docs, q)
    top = ranked[0]
    top_score = top["_score"]["score"]

    scores_summary = {r["finderSlug"]: r["_score"] for r in ranked[:10]}

    # ── Confidence floor — refuse to return weak picks in strict mode ─────
    if not has_acceptable_match(top_score, q.strict_mode):
        no_match = explain_no_match(q)
        alternatives = ranked[:3]
        rec_id = await _log_recommendation(
            device_id,
            q,
            ranked,
            None,  # no pick
            [a["finderSlug"] for a in alternatives],
            scores_summary,
            "no_match",
            no_match=True,
        )
        return RecommendResponse(
            pick=None,
            backups=[],
            why="",
            confidence="no_match",  # type: ignore[arg-type]
            query_struct=q,
            recId=rec_id,
            no_match=NoMatchPayload(**no_match),
            alternatives=[_to_out(a) for a in alternatives],
        )

    pick = top
    backups = ranked[1:3]
    why = explain(pick, q)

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
