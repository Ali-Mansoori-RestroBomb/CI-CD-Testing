"""Expected stock — per-ingredient forecast from opening + today's StockLog + historical pattern.

Computes what each ingredient's stock *should be* right now, so owners can spot variance
against the actual value held in `Ingredient.currentStock`. Phase B of the unified
inventory architecture.

Algorithm (per ingredient):
  opening         = today's DailyStock entry.openingStock (fallback: 0)
  consumed_so_far = -sum(StockLog.quantity) today, types in {consumption, waste}
                    + production adds stock, so we count production as negative consumption
  expected_use    = avg(sum of -quantity) across last LOOKBACK_WEEKS of same weekday,
                    up to the current hour-of-day (consumption + production only;
                    waste is irregular and would muddy the baseline)
  expected_now    = max(0, opening - max(consumed_so_far, expected_use))
  likely_variance = abs(actual - expected_now) / expected_now > VARIANCE_THRESHOLD
  confidence      = f(number of distinct weeks with history)
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

import structlog
from bson import ObjectId

from src.config.database import get_mongo_client
from src.orchestrator.inventory_source import V2, inventory_source
from src.orchestrator.tz_util import get_business_tz, to_local

log = structlog.get_logger()

LOOKBACK_WEEKS = 4
MAX_INGREDIENTS = 200
VARIANCE_THRESHOLD = 0.2


def _get_db():
    client = get_mongo_client()
    if client is None:
        return None
    return client.get_default_database()


def _parse_rid(restaurant_id: str):
    try:
        return ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return None


def _confidence(weeks: int) -> str:
    if weeks >= LOOKBACK_WEEKS:
        return "high"
    if weeks >= 2:
        return "medium"
    if weeks >= 1:
        return "low"
    return "insufficient_data"


def local_day_bounds(now_utc: datetime, tz: str) -> tuple[datetime, datetime]:
    """Naive-UTC (start, end) bounding the outlet-local day containing `now_utc`.

    Builds local midnight with its own tzinfo before converting to UTC, so the
    UTC offset applied is the one in effect at that local wall-clock moment
    (DST-safe) rather than the offset at `now_utc` itself.
    """
    aware = now_utc if now_utc.tzinfo is not None else now_utc.replace(tzinfo=timezone.utc)
    local_now = aware.astimezone(ZoneInfo(tz))
    local_midnight = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    start = local_midnight.astimezone(timezone.utc).replace(tzinfo=None)
    end = (local_midnight + timedelta(days=1)).astimezone(timezone.utc).replace(tzinfo=None)
    return start, end


def _mongo_dow(py_weekday: int) -> int:
    """Python Monday=0..Sunday=6  ->  MongoDB $dayOfWeek Sunday=1..Saturday=7."""
    return (py_weekday + 1) % 7 + 1


def _register_date(now_local: datetime) -> datetime:
    """The register-lookup key: naive UTC midnight of the outlet-local calendar day.

    Both `dailystocks.date` and `dailystocks_v2.date` are stored this way (see
    `server/src/controllers/dailyStock.controller.js` toDateOnly, and the v2 model) —
    so a single exact-match value works for both conventions.
    """
    d = now_local.date()
    return datetime(d.year, d.month, d.day)


async def get_expected_stock(
    restaurant_id: str,
    ingredient_ids: Optional[list[str]] = None,
    at_time: Optional[datetime] = None,
) -> dict:
    """Return per-ingredient expected stock + confidence.

    See module docstring for the algorithm. Returns an empty `items` list if MongoDB
    is not configured or the restaurant id is invalid.
    """
    db = _get_db()
    if db is None:
        return {"as_of": None, "items": []}

    rid = _parse_rid(restaurant_id)
    if rid is None:
        return {"as_of": None, "items": []}

    now = at_time or datetime.utcnow()

    # Resolve the outlet's timezone + inventory source BEFORE computing any window —
    # both "today" and which collections we read depend on them.
    tz = await get_business_tz(db, restaurant_id)
    now_local = to_local(now, tz)
    today_start, _ = local_day_bounds(now, tz)
    src = await inventory_source(db, restaurant_id)
    is_v2 = src is V2

    # 1. Load ingredients (optional id filter).
    ing_q: dict = {"restaurantId": rid, "isActive": {"$ne": False}}
    if ingredient_ids:
        ing_q["_id"] = {"$in": [ObjectId(i) for i in ingredient_ids if len(i) == 24]}
    cursor = db[src["ingredients"]].find(
        ing_q, {"name": 1, "unit": 1, src["stock"]: 1}
    )
    ingredients = await cursor.to_list(length=MAX_INGREDIENTS)

    # 2. Opening stock from today's register (dailystocks / dailystocks_v2). Both
    # conventions store `date` as UTC midnight of the outlet-local day, so both are
    # read with the same exact match — only the entry field name differs.
    ds_doc = await db[src["dailystocks"]].find_one(
        {"restaurantId": rid, "date": _register_date(now_local)}
    )
    opening_field = "opening" if is_v2 else "openingStock"
    opening_map: dict[str, float] = {}
    if ds_doc:
        for entry in ds_doc.get("entries", []) or []:
            opening_map[str(entry.get("ingredientId"))] = float(entry.get(opening_field) or 0)

    # 3. Today's consumption (consumption+waste lower stock; production raises it).
    today_pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "createdAt": {"$gte": today_start, "$lte": now},
                "type": {"$in": ["consumption", "production", "waste"]},
            }
        },
        {"$group": {"_id": "$ingredientId", "total": {"$sum": "$quantity"}}},
    ]
    today_rows = await db[src["stocklogs"]].aggregate(today_pipeline).to_list(length=1000)
    # StockLog.quantity is signed (consumption/waste negative, production positive).
    # consumed_so_far is the *net drain*: positive when stock went down.
    consumed_map: dict[str, float] = {str(r["_id"]): -float(r.get("total") or 0) for r in today_rows}

    # 4. Historical pattern — same weekday, last N weeks, up to the current hour of day.
    # Weekday/hour are computed in the outlet's timezone (both the pipeline and the `now` reference).
    hist_since = today_start - timedelta(weeks=LOOKBACK_WEEKS)
    hist_pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "type": {"$in": ["consumption", "production"]},
                "createdAt": {"$gte": hist_since, "$lt": today_start},
            }
        },
        {
            "$project": {
                "ingredientId": 1,
                "quantity": 1,
                "dow": {"$dayOfWeek": {"date": "$createdAt", "timezone": tz}},
                "hour": {"$hour": {"date": "$createdAt", "timezone": tz}},
                "week": {"$isoWeek": {"date": "$createdAt", "timezone": tz}},
                "year": {"$isoWeekYear": {"date": "$createdAt", "timezone": tz}},
            }
        },
        {
            "$match": {
                "dow": _mongo_dow(now_local.weekday()),
                "hour": {"$lte": now_local.hour},
            }
        },
        {
            "$group": {
                "_id": "$ingredientId",
                "total": {"$sum": "$quantity"},
                "weeks": {"$addToSet": {"y": "$year", "w": "$week"}},
            }
        },
    ]
    hist_rows = await db[src["stocklogs"]].aggregate(hist_pipeline).to_list(length=1000)
    hist_map: dict[str, dict] = {}
    for r in hist_rows:
        weeks_seen = max(1, len(r.get("weeks") or []))
        # Negate: historical drain magnitude (positive).
        avg_use = -float(r.get("total") or 0) / weeks_seen
        hist_map[str(r["_id"])] = {"avg_use": avg_use, "weeks": weeks_seen}

    # 5. Assemble response.
    items: list[dict] = []
    weekday_label = now_local.strftime("%A")
    for ing in ingredients:
        iid = str(ing["_id"])
        opening = opening_map.get(iid, 0.0)
        consumed_so_far = max(0.0, consumed_map.get(iid, 0.0))
        hist = hist_map.get(iid)
        weeks = (hist or {}).get("weeks", 0)
        avg_use = (hist or {}).get("avg_use", 0.0)

        confidence = _confidence(weeks)
        expected_additional = max(0.0, avg_use - consumed_so_far)

        # Use the larger of actual-so-far vs historical-expected as our best drain estimate.
        best_drain = max(consumed_so_far, avg_use)
        expected_now_raw = max(0.0, opening - best_drain)
        expected_now = None if confidence == "insufficient_data" else round(expected_now_raw, 3)

        actual = float(ing.get(src["stock"]) or 0)
        likely_variance = None
        if expected_now is not None and expected_now > 0:
            likely_variance = abs(actual - expected_now) / expected_now > VARIANCE_THRESHOLD

        items.append(
            {
                "ingredient_id": iid,
                "name": ing.get("name"),
                "unit": ing.get("unit"),
                "opening_stock": round(opening, 3),
                "consumed_so_far": round(consumed_so_far, 3),
                "expected_additional_consumption": round(expected_additional, 3),
                "expected_stock_now": expected_now,
                "actual_current_stock": round(actual, 3),
                "likely_variance": likely_variance,
                "confidence": confidence,
                "basis": f"{LOOKBACK_WEEKS} weeks x {weekday_label} pattern + today's orders",
            }
        )

    return {"as_of": now.isoformat(), "items": items}
