# src/awareness/profile.py
"""Operating profile — fetch 21d of data, compute the fingerprint, persist to `operating_profiles`."""

from datetime import datetime, timedelta, timezone

import structlog

from src.awareness.classify import classify_spot_semantics
from src.awareness.signals import order_signals, seating_signals, spot_signals
from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

WINDOW_DAYS = 21


def _coll():
    db = _get_db()
    return None if db is None else db["operating_profiles"]


async def _fetch(restaurant_id: str) -> dict:
    db = _get_db()
    if db is None:
        return {"orders": [], "sessions": [], "tables": [], "restaurant": {}}
    rid = _parse_rid(restaurant_id)
    since = datetime.now(timezone.utc) - timedelta(days=WINDOW_DAYS)
    orders = await db["orders"].find(
        {"restaurantId": rid, "createdAt": {"$gte": since}},
        {"orderType": 1, "tableType": 1, "source": 1, "tableId": 1, "total": 1,
         "createdAt": 1, "placedAt": 1, "sessionId": 1, "payment.paidAt": 1}).to_list(length=20000)
    sessions = await db["tablesessions"].find(
        {"restaurantId": rid, "createdAt": {"$gte": since}},
        {"tableId": 1, "startedAt": 1, "endedAt": 1}).to_list(length=20000)
    # Exclude auto-created "Counter Pickup" tables — their default capacity:4 would fake real seats
    # and distort seat-vs-slot toward SEAT for counter venues.
    tables = await db["tables"].find(
        {"restaurantId": rid, "isActive": {"$ne": False}, "tableType": {"$ne": "counter"}},
        {"capacity": 1}).to_list(length=2000)
    restaurant = await db["restaurants"].find_one({"_id": rid}, {"segment": 1}) or {}
    return {"orders": orders, "sessions": sessions, "tables": tables, "restaurant": restaurant}


def _summary(prof: dict) -> str:
    ss = prof["spotSemantics"]
    kind_hi = {"seat": "asli table (baithne wali jagah)", "slot": "order-slot (counter style)",
               "mixed": "mixed"}[ss["kind"]]
    peak = prof["rhythm"]["peakWindows"]
    peak_s = f", peak {peak[0]['start']}" if peak else ""
    return (f"{prof.get('segment') or 'restaurant'} — spots {kind_hi} tarah use ho rahe "
            f"(dwell ~{ss['medianDwellMinutes']}m){peak_s}. "
            f"{int(prof['serviceStyle']['takeaway']*100)}% takeaway.")


async def compute_profile(restaurant_id: str) -> dict:
    data = await _fetch(restaurant_id)
    spot = spot_signals(data["sessions"], WINDOW_DAYS)
    orders = order_signals(data["orders"])
    seats = seating_signals(data["tables"])
    seating = seats["seating_capacity"]
    # cvs is only meaningful when sessions were actually recorded; with no session data
    # concurrency_peak == 0 means "unknown", NOT "low" — abstain rather than vote SEAT.
    cvs = (round(spot["concurrency_peak"] / seating, 2)
           if (seating and spot["concurrency_peak"] > 0) else None)
    semantics = classify_spot_semantics({
        "median_dwell_min": spot["median_dwell_min"],
        "recycle_rate_per_day": spot["recycle_rate_per_day"],
        "seats_per_spot": seats["seats_per_spot"],
        "takeaway_ratio": orders["serviceStyle"]["takeaway"],
        "orders_per_session": orders["orders_per_session"],
        "pay_at_order_ratio": orders["pay_at_order_ratio"],
        "concurrency_vs_seating": cvs,
    })
    prof = {
        "restaurantId": restaurant_id,
        "computedAt": None,   # stamped by save_profile (Date.now unavailable to pure code)
        "windowDays": WINDOW_DAYS,
        "segment": data["restaurant"].get("segment"),
        "channelMix": orders["channelMix"],
        "container": orders["container"],
        "spotSemantics": {
            "kind": semantics["kind"], "confidence": semantics["confidence"],
            "medianDwellMinutes": spot["median_dwell_min"],
            "recycleRatePerDay": spot["recycle_rate_per_day"],
            "seatingCapacity": seats["seating_capacity"], "spotCount": seats["spot_count"],
            "seatsPerSpot": seats["seats_per_spot"],
            "ordersPerSession": orders["orders_per_session"],
            "payAtOrderRatio": orders["pay_at_order_ratio"],
            "concurrencyVsSeating": cvs,
            "basis": semantics["basis"],
        },
        "serviceStyle": orders["serviceStyle"],
        "rhythm": {**orders["rhythm"], "concurrencyPeak": spot["concurrency_peak"]},
    }
    prof["summary"] = _summary(prof)
    return prof


async def save_profile(restaurant_id: str, profile: dict) -> None:
    coll = _coll()
    if coll is None:
        return
    try:
        doc = {**profile, "computedAt": datetime.now(timezone.utc)}
        await coll.update_one({"restaurantId": restaurant_id}, {"$set": doc}, upsert=True)
    except Exception as e:
        log.warning("save_profile_failed", error=str(e)[:120])


async def get_profile(restaurant_id: str) -> dict | None:
    coll = _coll()
    if coll is None:
        return None
    try:
        return await coll.find_one({"restaurantId": restaurant_id}, {"_id": 0})
    except Exception as e:
        log.warning("get_profile_failed", error=str(e)[:120])
        return None
