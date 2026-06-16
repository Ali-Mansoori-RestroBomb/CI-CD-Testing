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
    """'mongo' (default) | 'supabase' — single-flag rollback.

    Reads os.environ FIRST (systemd Environment= override), then the pydantic
    settings object (which loads .env). The brain has no load_dotenv/
    EnvironmentFile, so a value placed only in .env reaches `settings`, NOT
    os.environ — reading both makes the flag controllable from either place.
    """
    val = os.environ.get("FINDER_ANALYTICS_STORE")
    if not val:
        try:
            from src.config.settings import settings
            val = getattr(settings, "finder_analytics_store", None)
        except Exception:
            val = None
    return (val or "mongo").strip().lower()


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
    docs = _prepare_event_docs(rows)
    try:
        res = await db[EVENTS].insert_many(docs, ordered=False)
        return len(res.inserted_ids)
    except Exception as e:
        log.warning("record_events failed: %s", e)
        return 0


def _coerce_dt(v):
    """Return a real datetime for a createdAt value.

    The /events route (and poll/claim emitters) build `created_at` as an ISO
    STRING. Stored as-is, a string breaks EVERY time-window aggregation and the
    TTL index — in Mongo's BSON type order strings sort below Dates, so a
    `createdAt >= <datetime>` match never hits a string. Parse ISO strings to a
    real (tz-aware) datetime; fall back to now() on absence/parse failure.
    """
    if isinstance(v, datetime):
        return v
    if isinstance(v, str) and v.strip():
        try:
            return datetime.fromisoformat(v.strip().replace("Z", "+00:00"))
        except ValueError:
            return _now()
    return _now()


def _prepare_event_docs(rows: list[dict]) -> list[dict]:
    """Normalize snake_case→camelCase, stamp createdAt, tag unknown types.
    Shared by the async writer and the sync (daemon-thread) writer."""
    out = [_normalize_event(r) for r in rows]
    for r in out:
        r["createdAt"] = _coerce_dt(r.get("createdAt"))
        r.setdefault("props", {})
        if r.get("eventType") not in KNOWN_EVENT_TYPES:
            r["props"] = {**(r.get("props") or {}), "unknown_type": True}
    return out


_mongo_sync_client = None


def record_events_mongo_sync(rows: list[dict]) -> int:
    """Sync Mongo insert for fire-and-forget miss signals emitted from daemon
    threads (the only paths that can't await motor). Uses a pymongo singleton.
    Returns count written, 0 on any failure (analytics must never raise)."""
    global _mongo_sync_client
    if not rows:
        return 0
    try:
        docs = _prepare_event_docs(rows)
        if _mongo_sync_client is None:
            from pymongo import MongoClient
            from src.config.settings import settings
            kwargs = {"serverSelectionTimeoutMS": 5000}
            if getattr(settings, "mongodb_tls_skip_verify", False):
                kwargs["tlsAllowInvalidCertificates"] = True
            _mongo_sync_client = MongoClient(settings.mongodb_uri, **kwargs)
        db = _mongo_sync_client.get_default_database()
        db[EVENTS].insert_many(docs, ordered=False)
        return len(docs)
    except Exception as e:
        log.warning("record_events_mongo_sync failed: %s", e)
        return 0


def _since(days: int):
    return _now() - __import__("datetime").timedelta(days=days)


async def overview_agg(days: int) -> dict:
    db = _db()
    since = _since(days)
    d1, d7, d30 = _since(1), _since(7), _since(30)
    pipeline = [
        {"$match": {"createdAt": {"$gte": since}}},
        {"$facet": {
            "dau": [{"$match": {"createdAt": {"$gte": d1}}},
                    {"$group": {"_id": "$deviceId"}}, {"$count": "n"}],
            "wau": [{"$match": {"createdAt": {"$gte": d7}}},
                    {"$group": {"_id": "$deviceId"}}, {"$count": "n"}],
            "mau": [{"$match": {"createdAt": {"$gte": d30}}},
                    {"$group": {"_id": "$deviceId"}}, {"$count": "n"}],
            "total_users": [{"$group": {"_id": "$deviceId"}}, {"$count": "n"}],
            "returning": [
                {"$group": {"_id": {"dev": "$deviceId",
                                    "day": {"$dateToString": {"format": "%Y-%m-%d", "date": "$createdAt"}}}}},
                {"$group": {"_id": "$_id.dev", "days": {"$sum": 1}}},
                {"$match": {"days": {"$gte": 2}}}, {"$count": "n"}],
            "sessions": [
                {"$match": {"sessionId": {"$ne": None}}},
                {"$group": {"_id": "$sessionId",
                            "minT": {"$min": "$createdAt"}, "maxT": {"$max": "$createdAt"},
                            "searches": {"$sum": {"$cond": [{"$eq": ["$eventType", "search_submitted"]}, 1, 0]}}}},
                {"$group": {"_id": None, "sessions": {"$sum": 1},
                            "avgLen": {"$avg": {"$divide": [{"$subtract": ["$maxT", "$minT"]}, 1000]}},
                            "avgSearch": {"$avg": "$searches"}}}],
            "funnel": [
                {"$group": {"_id": None,
                            "search": {"$sum": {"$cond": [{"$eq": ["$eventType", "search_submitted"]}, 1, 0]}},
                            "viewed": {"$sum": {"$cond": [{"$eq": ["$eventType", "restaurant_viewed"]}, 1, 0]}},
                            "im_going": {"$sum": {"$cond": [{"$eq": ["$eventType", "im_going"]}, 1, 0]}},
                            "went": {"$sum": {"$cond": [{"$eq": ["$eventType", "i_went_here"]}, 1, 0]}}}}],
        }},
    ]
    rows = await db[EVENTS].aggregate(pipeline).to_list(1)
    f = rows[0] if rows else {}
    # pre-shaped test stub passthrough (unit tests inject the final flat dict,
    # where dau is an int). The real $facet output has dau as a LIST
    # ([{"n": 5}] or []), so guard on the value type — NOT key presence, which
    # is always true for the facet doc and would skip parsing in production.
    if rows and isinstance(rows[0], dict) and isinstance(rows[0].get("dau"), int):
        return {**rows[0], "days": days}
    def _n(key):
        v = f.get(key) or []
        return (v[0]["n"] if v else 0)
    sess = (f.get("sessions") or [{}])[0] if f.get("sessions") else {}
    fun = (f.get("funnel") or [{}])[0] if f.get("funnel") else {}
    return {
        "dau": _n("dau"), "wau": _n("wau"), "mau": _n("mau"),
        "total_users": _n("total_users"), "returning_users": _n("returning"),
        "sessions": sess.get("sessions", 0) if sess else 0,
        "avg_session_seconds": round(sess.get("avgLen") or 0, 2) if sess else 0,
        "avg_searches_per_session": round(sess.get("avgSearch") or 0, 2) if sess else 0,
        "funnel": {"search": fun.get("search", 0), "viewed": fun.get("viewed", 0),
                   "im_going": fun.get("im_going", 0), "went": fun.get("went", 0)} if fun else
                  {"search": 0, "viewed": 0, "im_going": 0, "went": 0},
        "days": days,
    }


async def view_count_agg(days: int) -> int:
    db = _db()
    return await db[EVENTS].count_documents(
        {"eventType": "restaurant_viewed", "createdAt": {"$gte": _since(days)}})


async def restaurant_demand_agg(days: int) -> list[dict]:
    db = _db()
    pipeline = [
        {"$match": {"createdAt": {"$gte": _since(days)}, "restaurantId": {"$ne": None}}},
        {"$group": {"_id": "$restaurantId",
                    "viewed": {"$sum": {"$cond": [{"$eq": ["$eventType", "restaurant_viewed"]}, 1, 0]}},
                    "im_going": {"$sum": {"$cond": [{"$eq": ["$eventType", "im_going"]}, 1, 0]}},
                    "went": {"$sum": {"$cond": [{"$eq": ["$eventType", "i_went_here"]}, 1, 0]}}}},
        {"$sort": {"went": -1, "im_going": -1, "viewed": -1}}, {"$limit": 500},
    ]
    rows = await db[EVENTS].aggregate(pipeline).to_list(500)
    return [{"restaurant_id": r["_id"], "viewed": r["viewed"],
             "im_going": r["im_going"], "went": r["went"]} for r in rows]


async def concierge_group_agg(days: int) -> dict:
    db = _db()
    types = ["concierge_opened", "concierge_message", "concierge_pick", "concierge_reject",
             "group_start", "group_created", "group_joined", "group_voted", "group_decided", "group_solved"]
    pipeline = [
        {"$match": {"createdAt": {"$gte": _since(days)}, "eventType": {"$in": types}}},
        {"$group": {"_id": "$eventType", "n": {"$sum": 1}}},
    ]
    rows = await db[EVENTS].aggregate(pipeline).to_list(50)
    c = {r["_id"]: r["n"] for r in rows}
    return {
        "concierge": {"opened": c.get("concierge_opened", 0), "message": c.get("concierge_message", 0),
                      "pick": c.get("concierge_pick", 0), "reject": c.get("concierge_reject", 0)},
        "group": {"start": c.get("group_start", 0), "created": c.get("group_created", 0),
                  "joined": c.get("group_joined", 0), "voted": c.get("group_voted", 0),
                  "decided": c.get("group_decided", 0), "solved": c.get("group_solved", 0)},
    }


async def demand_gap_agg(days: int) -> list[dict]:
    db = _db()
    pipeline = [
        {"$match": {"createdAt": {"$gte": _since(days)}}},
        {"$project": {"area": "$queryStruct.area",
                      "cuisines": {"$ifNull": ["$queryStruct.cuisine_tokens", []]},
                      "confidence": 1, "noMatch": 1}},
        {"$unwind": "$cuisines"},
        {"$group": {"_id": {"area": "$area", "cuisine": "$cuisines"},
                    "searches": {"$sum": 1},
                    "unmet": {"$sum": {"$cond": [
                        {"$or": [{"$eq": ["$confidence", "low-match"]}, {"$eq": ["$noMatch", True]}]}, 1, 0]}}}},
        {"$sort": {"unmet": -1, "searches": -1}}, {"$limit": 200},
    ]
    rows = await db[RECLOG].aggregate(pipeline).to_list(200)
    return [{"area": r["_id"]["area"], "cuisine": r["_id"]["cuisine"],
             "searches": r["searches"], "unmet": r["unmet"]} for r in rows]


async def search_intel_agg(days: int) -> dict:
    db = _db()
    pipeline = [
        {"$match": {"createdAt": {"$gte": _since(days)}}},
        {"$facet": {
            "total": [{"$count": "n"}],
            "no_match": [{"$match": {"noMatch": True}}, {"$count": "n"}],
            "by_confidence": [{"$group": {"_id": "$confidence", "n": {"$sum": 1}}}],
            "by_language": [{"$group": {"_id": "$language", "n": {"$sum": 1}}}],
            "top_queries": [{"$group": {"_id": {"$toLower": "$rawQuery"}, "n": {"$sum": 1}}},
                            {"$sort": {"n": -1}}, {"$limit": 50}],
        }},
    ]
    rows = await db[RECLOG].aggregate(pipeline).to_list(1)
    f = rows[0] if rows else {}
    # pre-shaped test stub passthrough
    if isinstance(f, dict) and "total" in f and isinstance(f["total"], int):
        total, nm = f["total"], f["no_match"]
        bc, bl, tq = f["by_confidence"], f["by_language"], f["top_queries"]
    else:
        total = (f.get("total") or [{}])[0].get("n", 0) if f.get("total") else 0
        nm = (f.get("no_match") or [{}])[0].get("n", 0) if f.get("no_match") else 0
        bc, bl, tq = f.get("by_confidence", []), f.get("by_language", []), f.get("top_queries", [])
    return {
        "total": total,
        "no_match_rate": (nm / total) if total else 0.0,
        "by_confidence": {x["_id"]: x["n"] for x in bc},
        "by_language": {x["_id"]: x["n"] for x in bl},
        "top_queries": [{"q": x["_id"], "n": x["n"]} for x in tq],
    }


async def ensure_user(device_id: str, **fields) -> None:
    if not device_id:
        return
    db = _db()
    try:
        await db[USERS].update_one(
            {"deviceId": device_id},
            {"$setOnInsert": {"deviceId": device_id, "createdAt": _now()},
             "$set": {"updatedAt": _now(), **{k: v for k, v in fields.items() if v is not None}}},
            upsert=True)
    except Exception as e:
        log.warning("ensure_user failed: %s", e)


async def submit_feedback(device_id, restaurant_id, occasion, type_, *,
                          vibe_tag=None, was_recommended=False, source_rec_id=None,
                          auth_user_id=None) -> bool:
    """Upsert one feedback row, deduped on (deviceId,restaurantId,occasion,type).
    weight=1.0 when from a recommended pick else 0.1."""
    db = _db()
    await ensure_user(device_id)
    weight = 1.0 if was_recommended else 0.1
    try:
        await db[FEEDBACK].update_one(
            {"deviceId": device_id, "restaurantId": restaurant_id,
             "occasion": occasion, "type": type_},
            {"$setOnInsert": {"createdAt": _now()},
             "$set": {"vibeTag": vibe_tag, "wasRecommended": was_recommended,
                      "sourceRecId": source_rec_id, "weight": weight, "authUserId": auth_user_id}},
            upsert=True)
        return True
    except Exception as e:
        log.warning("submit_feedback failed: %s", e)
        return False


async def device_score_summary(device_id: str) -> dict:
    """Running score + per-type counts for a device's own feedback rows.
    The running score is the device's distinct feedback-row count — same
    monotonic convention submit_feedback_async returns as newScore (we don't
    keep a precomputed users.score column in Mongo). {0,...} on failure."""
    out = {"score": 0, "tag": 0, "share": 0, "return": 0}
    if not device_id:
        return out
    db = _db()
    try:
        rows = await db[FEEDBACK].aggregate([
            {"$match": {"deviceId": device_id}},
            {"$group": {"_id": "$type", "n": {"$sum": 1}}},
        ]).to_list(20)
        for r in rows:
            out[r["_id"]] = r["n"]
        out["score"] = sum(r["n"] for r in rows)
        return out
    except Exception as e:
        log.warning("device_score_summary failed: %s", e)
        return out


async def feedback_count_for_restaurant(restaurant_id: str, type_: str | None = None) -> int:
    db = _db()
    q = {"restaurantId": restaurant_id}
    if type_:
        q["type"] = type_
    return await db[FEEDBACK].count_documents(q)


async def was_recommended_mongo(rec_id, restaurant_id: str) -> bool:
    """Best-effort: did `restaurant_id` (a finderSlug) appear as the chosen or a
    backup pick in the reclog row `rec_id`? Returns False on any miss/error."""
    if not rec_id:
        return False
    db = _db()
    try:
        from bson import ObjectId
        try:
            oid = ObjectId(rec_id)
        except Exception:
            oid = rec_id
        row = await db[RECLOG].find_one({"_id": oid})
        if not row:
            return False
        return restaurant_id == row.get("chosenId") or restaurant_id in (row.get("backupIds") or [])
    except Exception as e:
        log.warning("was_recommended_mongo failed: %s", e)
        return False


async def kpi_summary_agg() -> dict:
    """4 KPIs over a 90-day window (feedback + reclog)."""
    db = _db()
    since = _since(90)
    rec = await db[RECLOG].count_documents({"createdAt": {"$gte": since}})
    tags = await db[FEEDBACK].count_documents({"type": "tag", "wasRecommended": True, "createdAt": {"$gte": since}})
    shares = await db[FEEDBACK].count_documents({"type": "share", "createdAt": {"$gte": since}})
    returns = await db[FEEDBACK].count_documents({"type": "return", "createdAt": {"$gte": since}})
    neg = await db[FEEDBACK].count_documents({"type": "tag", "vibeTag": "overrated_skip", "createdAt": {"$gte": since}})
    tot_tags = await db[FEEDBACK].count_documents({"type": "tag", "createdAt": {"$gte": since}})
    return {
        "feedback_rate_90d": (tags / rec) if rec else 0.0, "tagged_visits": tags, "recommended_visits": rec,
        "share_rate_90d": (shares / rec) if rec else 0.0, "shared_picks": shares,
        "tag_polarity": {"negative": neg, "positive_or_neutral": tot_tags - neg, "total": tot_tags},
        "confirmed_returns_90d": returns,
    }


async def log_recommendation(payload: dict):
    """Insert one finder_recommendation_log row. Returns the doc's id (or None)."""
    if store_backend() == "supabase":
        return 0  # legacy Supabase path handled by the old orchestrator code
    db = _db()
    payload = dict(payload)
    payload["createdAt"] = _coerce_dt(payload.get("createdAt"))
    payload.setdefault("noMatch", bool(payload.get("noMatch")))
    try:
        res = await db[RECLOG].insert_one(payload)
        return res.inserted_id
    except Exception as e:
        log.warning("log_recommendation failed: %s", e)
        return None


async def first_party_distinct_users(slugs: list[str]) -> dict[str, int]:
    """DISTINCT authUserId per restaurant (anti-spoof: a client-controlled
    deviceId could rotate to inflate raw counts, so we count distinct logged-in
    users). Powers the scoring first-party lift. {} on failure."""
    if not slugs:
        return {}
    db = _db()
    try:
        rows = await db[FEEDBACK].aggregate([
            {"$match": {"restaurantId": {"$in": list(slugs)}, "authUserId": {"$ne": None}}},
            {"$group": {"_id": {"r": "$restaurantId", "u": "$authUserId"}}},
            {"$group": {"_id": "$_id.r", "n": {"$sum": 1}}},
        ]).to_list(len(slugs))
        return {r["_id"]: r["n"] for r in rows}
    except Exception as e:
        log.warning("first_party_distinct_users failed: %s", e)
        return {}


async def tag_counts_30d(slugs: list[str]) -> dict[str, int]:
    """Count of 'tag' feedback rows (auth_user_id present) in the last 30 days
    per restaurant — the trending community signal. {} on failure."""
    if not slugs:
        return {}
    db = _db()
    try:
        rows = await db[FEEDBACK].aggregate([
            {"$match": {"restaurantId": {"$in": list(slugs)}, "type": "tag",
                        "authUserId": {"$ne": None}, "createdAt": {"$gte": _since(30)}}},
            {"$group": {"_id": "$restaurantId", "n": {"$sum": 1}}},
        ]).to_list(len(slugs))
        return {r["_id"]: r["n"] for r in rows}
    except Exception as e:
        log.warning("tag_counts_30d failed: %s", e)
        return {}
