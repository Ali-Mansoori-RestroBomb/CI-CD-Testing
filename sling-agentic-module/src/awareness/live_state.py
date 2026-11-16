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
REENGAGE_MIN = 45          # a table sitting this long is a good "kuch aur chahiye?" upsell moment
REENGAGE_MAX = 150         # beyond this they likely want the bill, not more food

IST = timezone(timedelta(hours=5, minutes=30))
_DAY_CACHE: dict = {}      # rid -> (expires_at, result) — day pace changes slowly; poll-safe


_FORGOTTEN = [
    "Arre ek spot kaafi der se khula pada hai — bhula toh nahi? Ek baar check kar lo!",
    "Boss, ek open spot ko time ho gaya — dekho zara, close karna hai kya?",
]
_STALE = [
    "Arre ek table kaafi der se open hai — session close karna bhool gaye kya? Dekh lo zara.",
    "Boss, ek table ka session abhi tak khula — ek baar confirm kar lo, band karna hai?",
]


def interpret_open_spot(minutes_open: float, spot_kind: str | None) -> dict | None:
    if spot_kind == "slot" and minutes_open >= FORGOTTEN_TAB_MIN:
        m = round(minutes_open)
        return {"kind": "forgotten_tab", "minutes": m, "message": _FORGOTTEN[m % len(_FORGOTTEN)]}
    if spot_kind == "seat" and minutes_open >= STALE_SEAT_MIN:
        m = round(minutes_open)
        return {"kind": "stale_session", "minutes": m, "message": _STALE[m % len(_STALE)]}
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

    sessions = []
    for s in data["open_sessions"]:
        st = s.get("startedAt")
        if st:
            sessions.append(((now - _aware(st)).total_seconds() / 60.0, s.get("tableId")))
    open_minutes = [m for m, _ in sessions]
    open_spots = len(open_minutes)
    oldest = round(max(open_minutes), 1) if open_minutes else 0

    alerts = []
    if spot_kind:
        for m in open_minutes:
            a = interpret_open_spot(m, spot_kind)
            if a:
                alerts.append(a)

    # Re-engagement: tables sitting a moderate time = a "jaake pooch, kuch aur chahiye?" upsell
    # moment (works for any dine-in venue — no profile needed). Take the oldest 2, with numbers.
    cand = sorted([(m, tid) for m, tid in sessions if REENGAGE_MIN <= m <= REENGAGE_MAX and tid],
                  reverse=True)[:6]
    reengage = []
    if cand:
        db = _get_db()
        nums = {}
        if db is not None:
            try:
                rows = await db["tables"].find(
                    {"_id": {"$in": [tid for _, tid in cand]}}, {"tableNumber": 1, "label": 1}
                ).to_list(length=10)
                for r in rows:
                    n = r.get("tableNumber")
                    nums[str(r["_id"])] = n if n not in (None,) else r.get("label")
            except Exception:
                pass
        reengage = [{"number": nums.get(str(tid)), "minutes": round(m)} for m, tid in cand]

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
        "mode": mode, "alerts": alerts, "reengage": reengage, "hasProfile": profile is not None,
    }


async def day_pace(restaurant_id: str, now: datetime | None = None) -> dict | None:
    """
    'Aaj billing kaisa chal raha' — today's orders so far vs the trailing 4 same-weekdays
    up to the same time of day (IST). Cached 5 min so it's safe to call on every poll.
    Returns None (no nag) unless there's a meaningful baseline.
    """
    now = now or datetime.now(timezone.utc)
    cached = _DAY_CACHE.get(restaurant_id)
    if cached and cached[0] > now:
        return cached[1]
    db = _get_db()
    if db is None:
        return None
    rid = _parse_rid(restaurant_id)
    ist_now = now.astimezone(IST)
    ist_mid = ist_now.replace(hour=0, minute=0, second=0, microsecond=0)
    day_start = ist_mid.astimezone(timezone.utc)
    into = (ist_now - ist_mid).total_seconds()

    today = await db["orders"].count_documents({"restaurantId": rid, "createdAt": {"$gte": day_start}})
    prev = []
    for k in range(1, 5):
        ws = day_start - timedelta(days=7 * k)
        we = ws + timedelta(seconds=into)
        prev.append(await db["orders"].count_documents(
            {"restaurantId": rid, "createdAt": {"$gte": ws, "$lt": we}}))
    nonzero = [n for n in prev if n > 0]
    avg = (sum(nonzero) / len(nonzero)) if nonzero else 0.0
    ratio = (today / avg) if avg > 0 else None
    result = {
        "today": today, "avg": round(avg, 1), "ratio": round(ratio, 2) if ratio is not None else None,
        # only nag when there's a real baseline (>=5 avg) and we're materially behind
        "low": bool(avg >= 5 and ratio is not None and ratio < 0.6),
        "pct": round((1 - ratio) * 100) if ratio is not None else None,
    }
    _DAY_CACHE[restaurant_id] = (now + timedelta(seconds=300), result)
    return result
