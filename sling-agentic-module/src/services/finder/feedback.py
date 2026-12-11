"""Supabase writes for vibe-tag / share / return feedback events + score read."""
import os
from typing import Optional

from src.models.finder import FeedbackRequest, FeedbackResponse, ScoreResponse

SCORE_WEIGHTS = {"tag": 1, "share": 2, "return": 5}
RATE_LIMIT_PER_HOUR = 5
RATE_LIMIT_PER_DAY = 20

_sb_client = None


def _sb():
    """Lazy supabase client init. Tests patch this whole function."""
    global _sb_client
    if _sb_client is None:
        from supabase import create_client
        from src.config.settings import settings
        _sb_client = create_client(
            settings.supabase_url, settings.supabase_service_key
        )
    return _sb_client


def _ensure_user(device_id: str) -> tuple[str, int]:
    sb = _sb()
    sel = sb.table("finder_users").select("id, score") \
        .eq("device_id", device_id).limit(1).execute()
    if sel.data:
        return sel.data[0]["id"], sel.data[0]["score"]
    ins = sb.table("finder_users").insert({"device_id": device_id}).execute()
    return ins.data[0]["id"], 0


def _was_recommended(rec_id: Optional[int], restaurant_id: str) -> bool:
    if not rec_id:
        return False
    sb = _sb()
    sel = sb.table("finder_recommendation_log") \
        .select("chosen_id, backup_ids").eq("id", rec_id).limit(1).execute()
    if not sel.data:
        return False
    row = sel.data[0]
    return restaurant_id == row.get("chosen_id") or restaurant_id in (row.get("backup_ids") or [])


def submit_feedback(req: FeedbackRequest, device_id: str, user_id: str | None = None) -> FeedbackResponse:
    """Submit a feedback event.

    Args:
        req:       The validated feedback payload.
        device_id: Anonymous device identifier (always present; used for
                   finder_users resolution, rate-limiting, and dedup).
        user_id:   Supabase-authenticated user id (sub claim). When provided
                   (i.e. when called from the login-gated /feedback route),
                   stored as ``auth_user_id`` on the event row so downstream
                   ranking queries can trust the contribution weight.
                   Callers that don't pass this arg (e.g. tests that stub the
                   service) still work; the column will be NULL.
    """
    sb = _sb()
    finder_user_id, current_score = _ensure_user(device_id)
    # `user_id` param carries the Supabase auth sub; `finder_user_id` is the
    # internal finder_users.id FK derived from the device_id.
    auth_user_id = user_id

    # Rate-limit ALL feedback types, not just tag — share (2pts) and return
    # (5pts) are higher-value and were previously unlimited (audit 2026-05-30).
    if not _rate_limit_ok(finder_user_id, req.type):
        from fastapi import HTTPException
        raise HTTPException(status_code=429, detail=f"{req.type} rate limit exceeded (5/hr, 20/day)")

    was_rec = _was_recommended(req.recId, req.restaurantId)
    weight = 1.0 if was_rec else 0.1

    # Dedup: skip if this user already submitted this type for (restaurant, occasion)
    dup = sb.table("finder_feedback_events").select("id") \
        .eq("user_id", finder_user_id) \
        .eq("restaurant_id", req.restaurantId) \
        .eq("occasion", req.occasion) \
        .eq("type", req.type) \
        .limit(1).execute()
    if dup.data and len(dup.data) > 0:
        return FeedbackResponse(ok=True, newScore=current_score)

    sb.table("finder_feedback_events").insert({
        "user_id": finder_user_id,
        "restaurant_id": req.restaurantId,
        "occasion": req.occasion,
        "type": req.type,
        "vibe_tag": req.vibeTag,
        "was_recommended": was_rec,
        "source_rec_id": req.recId,
        "weight": weight,
        # Store the verified Supabase auth identity alongside the anonymous
        # device-resolved FK so ranking queries can distinguish trusted votes.
        # NULL when called without authentication (backward-compat).
        "auth_user_id": auth_user_id,
    }).execute()

    delta = int(SCORE_WEIGHTS[req.type] * weight) or 1
    new_score = current_score + delta
    sb.table("finder_users").update({"score": new_score}).eq("id", finder_user_id).execute()
    return FeedbackResponse(ok=True, newScore=new_score)


async def submit_feedback_async(req: FeedbackRequest, device_id: str, user_id: str | None = None) -> FeedbackResponse:
    """Mongo-backed feedback write (flag-gated; see store_backend()=='mongo').

    Persists via analytics_store.submit_feedback, deduped on
    (deviceId, restaurantId, occasion, type). Returns the running score as the
    count of this device's distinct feedback rows × the per-type weight, so the
    client still gets a monotonic newScore without the Supabase users table.
    """
    from src.services.finder import analytics_store
    was_rec = await analytics_store.was_recommended_mongo(req.recId, req.restaurantId)
    await analytics_store.submit_feedback(
        device_id, req.restaurantId, req.occasion, req.type,
        vibe_tag=req.vibeTag, was_recommended=was_rec,
        source_rec_id=req.recId, auth_user_id=user_id,
    )
    # Cheap derived score: total feedback rows for this restaurant isn't the
    # user's score; we approximate the user's score by their own row count.
    count = await analytics_store._db()[analytics_store.FEEDBACK].count_documents({"deviceId": device_id})
    return FeedbackResponse(ok=True, newScore=count)


async def get_score_async(device_id: str) -> ScoreResponse:
    """Mongo-backed score read (flag-gated; store_backend()=='mongo').
    Mirrors get_score's shape from the device's own feedback rows — avoids the
    empty Supabase finder_users table (and orphaned _ensure_user inserts)."""
    from src.services.finder import analytics_store
    s = await analytics_store.device_score_summary(device_id)
    return ScoreResponse(
        score=s["score"],
        tagCount=s["tag"],
        shareCount=s["share"],
        returnCount=s["return"],
    )


def get_score(device_id: str) -> ScoreResponse:
    sb = _sb()
    user_id, score = _ensure_user(device_id)
    counts_res = sb.rpc("finder_count_feedback_by_type", {"u_id": user_id}).execute()
    counts = {row["type"]: row["count"] for row in (counts_res.data or [])}
    return ScoreResponse(
        score=score,
        tagCount=counts.get("tag", 0),
        shareCount=counts.get("share", 0),
        returnCount=counts.get("return", 0),
    )


from datetime import datetime, timedelta, timezone


def _event_count_window(user_id: str, hours: int, ftype: str) -> int:
    """Return the number of `ftype` feedback events this user submitted in the
    last `hours` window. Uses a tz-aware UTC cutoff to match the timestamptz
    column."""
    sb = _sb()
    since = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
    res = sb.table("finder_feedback_events").select("id", count="exact") \
        .eq("user_id", user_id).eq("type", ftype).gte("created_at", since).execute()
    return res.count or 0


def _rate_limit_ok(user_id: str, ftype: str) -> bool:
    """Return True if the user is under both 5/hr and 20/day caps for this
    feedback type."""
    return (
        _event_count_window(user_id, 1, ftype) < RATE_LIMIT_PER_HOUR
        and _event_count_window(user_id, 24, ftype) < RATE_LIMIT_PER_DAY
    )
