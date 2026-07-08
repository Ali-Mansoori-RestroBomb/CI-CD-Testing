"""Predictive Advisor gatherers (Phase 3D) — forecast problems before they happen.

- Depletion clock: which ingredients (still stocked) will run out within LEAD_DAYS, from the
  stocklogs drain rate → a pre-drafted reorder.
- Tomorrow demand: a heads-up when the day-of-week forecast says tomorrow is notably busy.

Both return standard AdvisorItems and are wired into compute_advisor's gather list.
"""

from datetime import datetime, timedelta, timezone

import structlog

from src.orchestrator.revenue_forecast import get_revenue_forecast
from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

LEAD_DAYS = 2      # warn when an ingredient will run out within this many days
DRAIN_WINDOW_DAYS = 28


def days_left(current_stock, avg_daily_drain):
    if not avg_daily_drain or avg_daily_drain <= 0:
        return None
    return current_stock / avg_daily_drain


def _build_depletion(restaurant_id, ingredients, drain_by_id, lead_days=LEAD_DAYS):
    items = []
    for ing in ingredients:
        ing_id = str(ing.get("_id") or ing.get("id") or "")
        cur = ing.get("currentStock", 0) or 0
        if cur <= 0:
            continue   # already empty → reactive low-stock item, not predictive
        dl = days_left(cur, drain_by_id.get(ing_id))
        if dl is None or dl > lead_days:
            continue
        name, unit = ing.get("name", "?"), ing.get("unit", "")
        reorder = round(drain_by_id[ing_id] * 7, 2)   # ~a week of runway
        when = "aaj" if dl < 1 else f"~{round(dl, 1)} din mein"
        items.append({
            "id": f"depletion:{ing_id}",
            "category": "depletion",
            "title": f"📉 {name} {when} khatam ho jayega — abhi order karo",
            "impact_inr": 300,
            "urgency": 0.9 if dl < 1 else 0.6,
            "confidence": 0.7,
            "action": {
                "label": f"Reorder {reorder} {unit} {name}",
                "tool": "tool_add_ingredient_stock",
                "params": {"restaurant_id": restaurant_id, "ingredient_id": ing_id,
                           "quantity": reorder, "ingredient_name": name, "unit": unit},
            },
        })
    return items


async def _fetch_depletion(restaurant_id, now):
    db = _get_db()
    if db is None:
        return {"ingredients": [], "drain_by_id": {}}
    rid = _parse_rid(restaurant_id)
    ingredients = await db["ingredients"].find(
        {"restaurantId": rid},
        {"name": 1, "currentStock": 1, "unit": 1, "minimumStock": 1}).to_list(length=3000)
    since = now - timedelta(days=DRAIN_WINDOW_DAYS)
    drain_by_id = {}
    try:
        cursor = db["stocklogs"].aggregate([
            {"$match": {"restaurantId": rid, "createdAt": {"$gte": since},
                        "type": {"$in": ["consumption", "waste"]}}},
            {"$group": {"_id": "$ingredientId", "total": {"$sum": {"$abs": "$quantity"}}}},
        ])
        async for row in cursor:
            if row.get("_id") is not None:
                drain_by_id[str(row["_id"])] = row["total"] / float(DRAIN_WINDOW_DAYS)
    except Exception as e:
        log.warning("depletion_drain_agg_failed", error=str(e)[:120])
    return {"ingredients": ingredients, "drain_by_id": drain_by_id}


async def depletion_items(restaurant_id):
    now = datetime.now(timezone.utc)
    data = await _fetch_depletion(restaurant_id, now)
    return _build_depletion(restaurant_id, data["ingredients"], data["drain_by_id"])
