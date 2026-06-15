"""MongoDB-backed finder analytics — the single interface for the event stream,
recommendation log, feedback, and users. Replaces the Supabase analytics path.
Backend selected by FINDER_ANALYTICS_STORE ('mongo' default | 'supabase')."""
import os
import logging
from datetime import datetime, timezone

log = logging.getLogger("finder.analytics_store")

EVENTS = "finder_events"
RECLOG = "finder_recommendation_log"
FEEDBACK = "finder_feedback_events"
USERS = "finder_users"

# Open registry of event types. Known types validate cleanly; unknown types are
# accepted (never dropped) and tagged props.unknown_type=True so we can spot
# un-registered events without a migration to add them.
KNOWN_EVENT_TYPES = frozenset({
    "app_open", "session_start", "search_submitted", "quick_prompt_tapped",
    "voice_used", "structured_step", "search_known_item", "search_suggestion_tap",
    "recommend_shown", "no_match", "refine_used", "show_another", "backup_clicked",
    "alternative_clicked", "near_miss_clicked", "restaurant_viewed", "action_call",
    "action_directions", "action_zomato", "action_eazydiner", "action_whatsapp_share",
    "action_website", "action_google_reviews", "im_going", "i_went_here",
    "vibe_card_shared", "score_viewed", "story_share", "story_share_open",
    "trending_viewed", "trending_clicked", "coverage_miss", "waitlist_joined",
    "login_prompt_shown", "login_prompt_shown_gate", "login_completed",
    "concierge_opened", "concierge_message", "concierge_pick", "concierge_error",
    "concierge_retry", "concierge_reject", "concierge_new_chat", "concierge_voice_used",
    "concierge_near_me_located", "concierge_near_me_denied",
    "group_start", "group_created", "group_joined", "group_voted", "group_solved",
    "group_decided", "claim_link_clicked", "profile_claim_started",
    "profile_claim_completed", "redemption_screen_shown", "search_impression",
    "detail_view", "poll_option_impression", "poll_vote", "poll_won",
    "card_impression", "card_opened", "result_rail_swiped", "detail_dwell",
    "back_to_search", "location_prompt_shown", "location_granted", "location_denied",
    "location_blocked", "geo_city_resolved", "qr_scanned", "deeplink_opened",
    "share_link_opened", "push_received", "push_opened", "push_dismissed",
    "return_visit", "pwa_installed", "group_invite_shared", "group_link_opened",
    "group_abandoned", "action_menu_viewed", "action_photos_viewed", "action_instagram",
    "offer_viewed", "offer_claimed", "offer_redeemed", "action_reserve",
    "reservation_requested", "reservation_confirmed", "action_order_online",
    "order_started", "order_placed",
})

EVENTS_TTL_DAYS = 90
RECLOG_TTL_DAYS = 90


def store_backend() -> str:
    """'mongo' (default) | 'supabase' — single-flag rollback."""
    return os.environ.get("FINDER_ANALYTICS_STORE", "mongo").strip().lower()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _db():
    from src.services.finder.locations import _db as _finder_db
    return _finder_db()


async def ensure_indexes() -> None:
    """Create the analytics indexes idempotently. Safe to call at startup."""
    db = _db()
    try:
        await db[EVENTS].create_index([("eventType", 1), ("createdAt", -1)])
        await db[EVENTS].create_index([("restaurantId", 1), ("eventType", 1)])
        await db[EVENTS].create_index([("area", 1), ("createdAt", -1)])
        await db[EVENTS].create_index([("deviceId", 1), ("createdAt", -1)])
        await db[EVENTS].create_index([("sessionId", 1)])
        await db[EVENTS].create_index("createdAt", expireAfterSeconds=EVENTS_TTL_DAYS * 86400)
        await db[RECLOG].create_index([("createdAt", -1)])
        await db[RECLOG].create_index([("noMatch", 1)])
        await db[RECLOG].create_index([("deviceId", 1)])
        await db[RECLOG].create_index("createdAt", expireAfterSeconds=RECLOG_TTL_DAYS * 86400)
        await db[FEEDBACK].create_index(
            [("deviceId", 1), ("restaurantId", 1), ("occasion", 1), ("type", 1)], unique=True)
        await db[FEEDBACK].create_index([("restaurantId", 1), ("occasion", 1)])
        await db[FEEDBACK].create_index([("createdAt", -1)])
        await db[USERS].create_index([("deviceId", 1)], unique=True)
    except Exception as e:  # never let index setup break startup
        log.warning("analytics ensure_indexes failed: %s", e)


# The /events route + legacy callers build rows in snake_case (the old Supabase
# schema). The Mongo collection + all dashboards use camelCase, so normalize on
# the way in — a snake_case doc would otherwise be invisible to every dashboard.
_EVENT_KEY_MAP = {
    "event_type": "eventType", "device_id": "deviceId", "session_id": "sessionId",
    "restaurant_id": "restaurantId", "created_at": "createdAt",
    "viewer_id": "viewerId", "poll_id": "pollId", "result_position": "resultPosition",
}


def _normalize_event(r: dict) -> dict:
    """Map snake_case event keys to the canonical camelCase Mongo shape; pass
    already-camelCase keys through. None values are kept (analytics filter on them)."""
    out = {}
    for k, v in r.items():
        out[_EVENT_KEY_MAP.get(k, k)] = v
    return out


async def record_events(rows: list[dict]) -> int:
    """Bulk-insert event rows into finder_events. Stamps createdAt if absent.
    Fire-and-forget semantics — returns count written, 0 on any failure."""
    if not rows:
        return 0
    if store_backend() == "supabase":
        from src.services.finder.events import record_events_sync
        import asyncio
        return await asyncio.to_thread(record_events_sync, rows)
    db = _db()
    now = _now()
    rows = [_normalize_event(r) for r in rows]
    for r in rows:
        r.setdefault("createdAt", now)
        r.setdefault("props", {})
        if r.get("eventType") not in KNOWN_EVENT_TYPES:
            r["props"] = {**(r.get("props") or {}), "unknown_type": True}
    try:
        res = await db[EVENTS].insert_many(rows, ordered=False)
        return len(res.inserted_ids)
    except Exception as e:
        log.warning("record_events failed: %s", e)
        return 0


async def log_recommendation(payload: dict):
    """Insert one finder_recommendation_log row. Returns the doc's id (or None)."""
    if store_backend() == "supabase":
        return 0  # legacy Supabase path handled by the old orchestrator code
    db = _db()
    payload = dict(payload)
    payload.setdefault("createdAt", _now())
    payload.setdefault("noMatch", bool(payload.get("noMatch")))
    try:
        res = await db[RECLOG].insert_one(payload)
        return res.inserted_id
    except Exception as e:
        log.warning("log_recommendation failed: %s", e)
        return None
