"""Par suggester — nightly computation of `suggestedMinimumStock` for each ingredient.

Phase C of the unified inventory architecture. Every ingredient gets a brain-computed
reorder point, refreshed nightly at ~02:00 IST. Owner accepts with one tap.

Algorithm (per ingredient):
  avg_daily_usage = sum(abs(StockLog.quantity)) over last LOOKBACK_DAYS days
                    (types: consumption + production) / distinct_days_seen
  lead_time_days  = Supplier.leadTimeDays (fallback DEFAULT_LEAD_TIME_DAYS)
  suggested_par   = ceil(avg_daily_usage * lead_time_days * (1 + SAFETY_PCT))

Skip (suggestion=null) when an ingredient has < MIN_DAYS_OF_DATA distinct days of
usage — we don't have enough history to suggest a par without misleading the owner.

Slice 8a (cutover readiness): v2 outlets (`Restaurant.flags.inventoryV2`) read
`stocklogs_v2`/`ingredients_v2` instead of the legacy collections and write
`suggestedPar`/`suggestedParAt`/`suggestedParBasis` instead of the legacy
`suggestedMinimumStock*` fields. The v2 ledger also carries an `opening_balance`
row per ingredient (referenceType) — it's written with type `purchase`, so the
`type in {consumption, production}` filter already excludes it, but the `$match`
excludes it explicitly by referenceType too, matching the design's aggregation
contract. `StockLog.quantity` is signed the same way in both schemas (negative
for consumption, positive for production), so `abs()` behaves identically.
Legacy outlets are unaffected — same collections, same field names as before.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta
from typing import Optional

import structlog
from bson import ObjectId

from src.orchestrator.tz_util import get_business_tz
from src.orchestrator.inventory_source import LEGACY, V2, is_inventory_v2
from pymongo import UpdateOne

from src.config.database import get_mongo_client

log = structlog.get_logger()

LOOKBACK_DAYS = 28
SAFETY_PCT = 0.2
DEFAULT_LEAD_TIME_DAYS = 2
MIN_DAYS_OF_DATA = 14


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


def _compute_par(avg_daily: float, lead_days: float) -> int:
    raw = avg_daily * lead_days * (1 + SAFETY_PCT)
    return max(1, math.ceil(raw))


async def compute_and_store_par_suggestions(
    restaurant_id: str,
    at_time: Optional[datetime] = None,
) -> dict:
    """Compute suggested par for every ingredient and persist via bulk_write.

    Returns {"updated": int, "skipped": int}. `updated` counts ingredients whose
    suggestedMinimumStock was set (including when the suggestion unchanged — we
    always refresh the timestamp). `skipped` counts ingredients with insufficient
    history (< MIN_DAYS_OF_DATA).
    """
    db = _get_db()
    if db is None:
        return {"updated": 0, "skipped": 0}

    rid = _parse_rid(restaurant_id)
    if rid is None:
        return {"updated": 0, "skipped": 0}

    now = at_time or datetime.utcnow()
    since = now - timedelta(days=LOOKBACK_DAYS)
    tz = await get_business_tz(db, restaurant_id)
    is_v2 = await is_inventory_v2(db, restaurant_id)
    src = V2 if is_v2 else LEGACY

    # 1. Aggregate usage by ingredient (consumption + production).
    match: dict = {
        "restaurantId": rid,
        "type": {"$in": ["consumption", "production"]},
        "createdAt": {"$gte": since},
    }
    if is_v2:
        # Belt-and-suspenders: the type filter above already excludes it
        # (opening balances are written with type 'purchase'), but the v2
        # ledger's aggregation contract excludes opening_balance explicitly.
        match["referenceType"] = {"$ne": "opening_balance"}

    pipeline = [
        {"$match": match},
        {
            "$group": {
                "_id": "$ingredientId",
                "total_abs": {"$sum": {"$abs": "$quantity"}},
                "days": {
                    "$addToSet": {
                        "$dateToString": {"format": "%Y-%m-%d", "date": "$createdAt", "timezone": tz}
                    }
                },
            }
        },
    ]
    rows = await db[src["stocklogs"]].aggregate(pipeline).to_list(length=5000)

    usage_map: dict[str, dict] = {}
    for r in rows:
        days_with_data = len(r.get("days") or [])
        total_abs = float(r.get("total_abs") or 0)
        usage_map[str(r["_id"])] = {
            "total_abs": total_abs,
            "days_with_data": days_with_data,
        }

    # 2. Load ingredients (active only) + their supplier's lead time.
    ingredients = await db[src["ingredients"]].find(
        {"restaurantId": rid, "isActive": {"$ne": False}},
        {"supplierId": 1},
    ).to_list(length=5000)

    supplier_ids = {ing["supplierId"] for ing in ingredients if ing.get("supplierId")}
    supplier_leads: dict[str, float] = {}
    if supplier_ids:
        suppliers = await db["suppliers"].find(
            {"_id": {"$in": list(supplier_ids)}},
            {"leadTimeDays": 1},
        ).to_list(length=1000)
        for s in suppliers:
            lt = s.get("leadTimeDays")
            if isinstance(lt, (int, float)) and lt > 0:
                supplier_leads[str(s["_id"])] = float(lt)

    # 3. Build bulk ops.
    par_field, par_at_field, par_basis_field = (
        ("suggestedPar", "suggestedParAt", "suggestedParBasis")
        if is_v2
        else ("suggestedMinimumStock", "suggestedMinimumStockAt", "suggestedMinimumStockBasis")
    )
    ops = []
    updated = 0
    skipped = 0
    for ing in ingredients:
        iid = str(ing["_id"])
        u = usage_map.get(iid)
        if not u or u["days_with_data"] < MIN_DAYS_OF_DATA:
            skipped += 1
            continue

        avg_daily = u["total_abs"] / max(1, u["days_with_data"])
        lead_days = DEFAULT_LEAD_TIME_DAYS
        sid = ing.get("supplierId")
        if sid and str(sid) in supplier_leads:
            lead_days = supplier_leads[str(sid)]

        par = _compute_par(avg_daily, lead_days)
        basis = (
            f"avg {avg_daily:.2f}/day over {u['days_with_data']} days "
            f"x {lead_days:.0f}d lead x 1.2 buffer"
        )

        ops.append(
            UpdateOne(
                {"_id": ing["_id"]},
                {
                    "$set": {
                        par_field: par,
                        par_at_field: now,
                        par_basis_field: basis,
                    }
                },
            )
        )
        updated += 1

    if ops:
        await db[src["ingredients"]].bulk_write(ops, ordered=False)

    log.info(
        "par_suggester_done",
        restaurant_id=str(rid),
        updated=updated,
        skipped=skipped,
        v2=is_v2,
    )
    return {"updated": updated, "skipped": skipped}
