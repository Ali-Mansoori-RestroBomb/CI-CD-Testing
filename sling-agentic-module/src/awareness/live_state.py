# src/awareness/live_state.py
"""Live state — 'what's happening right now', interpreted THROUGH the learned profile.

Computed on demand from Mongo (open sessions + last-hour orders) + the Plan-1 operating profile.
The same live fact means different things per venue: a long-open spot is a forgotten tab at a
slot venue, a normal diner at a seat venue — that interpretation is the whole point.
"""

from datetime import datetime, timedelta, timezone

import structlog

from src.awareness.profile import get_profile
from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

FORGOTTEN_TAB_MIN = 20     # a SLOT spot open this long is likely a forgotten/abandoned tab
STALE_SEAT_MIN = 180       # a SEAT spot open this long is likely an unclosed session


def interpret_open_spot(minutes_open: float, spot_kind: str | None) -> dict | None:
    if spot_kind == "slot" and minutes_open >= FORGOTTEN_TAB_MIN:
        m = round(minutes_open)
        return {"kind": "forgotten_tab", "minutes": m,
                "message": f"Spot {m} min se open — bhula toh nahi? Close karo."}
    if spot_kind == "seat" and minutes_open >= STALE_SEAT_MIN:
        m = round(minutes_open)
        return {"kind": "stale_session", "minutes": m,
                "message": f"Table {m} min se open — session close karna bhool gaye?"}
    return None


def hour_pace(hour_orders: float, baseline_for_hour: float | None) -> str:
    if not baseline_for_hour or baseline_for_hour <= 0:
        return "unknown"
    ratio = hour_orders / baseline_for_hour
    if ratio >= 1.5:
        return "busy"
    if ratio <= 0.5:
        return "slow"
    return "normal"


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


async def _fetch_live(restaurant_id: str, now: datetime) -> dict:
    db = _get_db()
    if db is None:
        return {"open_sessions": [], "hour_orders": 0, "profile": None}
    rid = _parse_rid(restaurant_id)
    open_sessions = await db["tablesessions"].find(
        {"restaurantId": rid, "endedAt": None}, {"startedAt": 1, "tableId": 1}).to_list(length=1000)
    hour_orders = await db["orders"].count_documents(
        {"restaurantId": rid, "createdAt": {"$gte": now - timedelta(hours=1)}})
    profile = await get_profile(restaurant_id)
    return {"open_sessions": open_sessions, "hour_orders": hour_orders, "profile": profile}


async def compute_live_state(restaurant_id: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    data = await _fetch_live(restaurant_id, now)
    profile = data["profile"]
    spot_kind = ((profile or {}).get("spotSemantics") or {}).get("kind") if profile else None

    open_minutes = []
    for s in data["open_sessions"]:
        st = s.get("startedAt")
        if st:
            open_minutes.append((now - _aware(st)).total_seconds() / 60.0)
    open_spots = len(open_minutes)
    oldest = round(max(open_minutes), 1) if open_minutes else 0

    alerts = []
    if spot_kind:
        for m in open_minutes:
            a = interpret_open_spot(m, spot_kind)
            if a:
                alerts.append(a)

    baseline = None
    if profile:
        hb = (profile.get("rhythm") or {}).get("hourlyBaseline")
        if isinstance(hb, list) and len(hb) == 24:
            baseline = hb[now.hour]   # UTC clock hour — matches Plan 1's baseline indexing
    mode = hour_pace(data["hour_orders"], baseline)

    return {
        "restaurantId": restaurant_id,
        "openSpots": open_spots, "oldestOpenSpotMinutes": oldest,
        "spotKindNow": spot_kind, "hourOrders": data["hour_orders"],
        "hourBaseline": round(baseline, 2) if baseline is not None else None,
        "mode": mode, "alerts": alerts, "hasProfile": profile is not None,
    }
