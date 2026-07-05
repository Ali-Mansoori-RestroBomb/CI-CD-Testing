"""Revenue forecast — predict next N days based on historical patterns."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import structlog
from bson import ObjectId

from src.config.database import get_mongo_client
from src.orchestrator.tz_util import get_business_tz

log = structlog.get_logger()

DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(rid: str):
    try:
        return ObjectId(rid) if len(rid) == 24 else rid
    except Exception:
        return rid


async def get_revenue_forecast(restaurant_id: str, days: int = 7) -> dict:
    """Forecast revenue for next N days using day-of-week averages from last 8 weeks."""
    db = _get_db()
    if db is None:
        return {"forecast": [], "summary": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    tz = await get_business_tz(db, restaurant_id)
    orders_col = db["orders"]
    lookback = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(weeks=8)

    # Daily revenue aggregation for last 8 weeks
    pipeline = [
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": lookback},
            "status": {"$in": ["served", "delivered"]},
            "internal.isInternal": {"$ne": True},
        }},
        {"$group": {
            "_id": {
                "date": {"$dateToString": {"format": "%Y-%m-%d", "date": "$createdAt", "timezone": tz}},
                "dayOfWeek": {"$dayOfWeek": {"date": "$createdAt", "timezone": tz}},  # 1=Sun, 7=Sat
            },
            "revenue": {"$sum": "$total"},
            "order_count": {"$sum": 1},
        }},
    ]
    daily = await orders_col.aggregate(pipeline).to_list(length=500)

    if not daily:
        return {"forecast": [], "summary": "Not enough data for forecasting"}

    # Build day-of-week averages (MongoDB dayOfWeek: 1=Sun..7=Sat → Python: 0=Mon..6=Sun)
    dow_revenue: dict[int, list[float]] = {i: [] for i in range(7)}
    dow_orders: dict[int, list[int]] = {i: [] for i in range(7)}
    for d in daily:
        # Convert MongoDB dayOfWeek (1=Sun) to Python (0=Mon)
        mongo_dow = d["_id"]["dayOfWeek"]
        py_dow = (mongo_dow - 2) % 7  # 1→6(Sun), 2→0(Mon), ..., 7→5(Sat)
        dow_revenue[py_dow].append(d["revenue"])
        dow_orders[py_dow].append(d["order_count"])

    dow_avg_rev = {}
    dow_avg_ord = {}
    for i in range(7):
        vals = dow_revenue[i]
        dow_avg_rev[i] = sum(vals) / len(vals) if vals else 0
        ords = dow_orders[i]
        dow_avg_ord[i] = sum(ords) / len(ords) if ords else 0

    # Generate forecast
    today = datetime.now(timezone.utc).replace(tzinfo=None)
    forecast = []
    total_predicted = 0
    for offset in range(1, days + 1):
        target = today + timedelta(days=offset)
        dow = target.weekday()
        predicted_rev = round(dow_avg_rev.get(dow, 0), 2)
        predicted_ord = round(dow_avg_ord.get(dow, 0))
        total_predicted += predicted_rev
        forecast.append({
            "date": target.strftime("%Y-%m-%d"),
            "day": DAY_NAMES[dow],
            "predicted_revenue": predicted_rev,
            "predicted_orders": predicted_ord,
            "confidence": "high" if len(dow_revenue.get(dow, [])) >= 4 else "medium" if len(dow_revenue.get(dow, [])) >= 2 else "low",
        })

    return {
        "forecast": forecast,
        "total_predicted_revenue": round(total_predicted, 2),
        "method": "day_of_week_avg_8w",
        "summary": f"Predicted ₹{round(total_predicted):,} revenue over next {days} days",
    }
