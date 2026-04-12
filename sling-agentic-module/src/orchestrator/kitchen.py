"""Kitchen intelligence — bottleneck detection and order sequencing."""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone

import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings

log = structlog.get_logger()


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(rid: str):
    try:
        return ObjectId(rid) if len(rid) == 24 else rid
    except Exception:
        return rid


async def get_bottlenecks(restaurant_id: str) -> dict:
    """Identify items causing kitchen delays based on order prep times."""
    db = _get_db()
    if db is None:
        return {"bottlenecks": [], "summary": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    orders_col = db["orders"]
    since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=7)

    # Aggregate avg prep time per item
    pipeline = [
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": since},
            "status": {"$in": ["served", "delivered", "ready"]},
        }},
        {"$unwind": "$items"},
        {"$group": {
            "_id": "$items.name",
            "avg_prep_mins": {"$avg": {
                "$divide": [
                    {"$subtract": [
                        {"$ifNull": ["$readyAt", "$updatedAt"]},
                        "$createdAt",
                    ]},
                    60000,
                ]
            }},
            "order_count": {"$sum": 1},
            "total_qty": {"$sum": "$items.quantity"},
        }},
        {"$sort": {"avg_prep_mins": -1}},
        {"$limit": 15},
    ]
    items = await orders_col.aggregate(pipeline).to_list(length=15)

    if not items:
        return {"bottlenecks": [], "summary": "Not enough order data for bottleneck analysis"}

    avg_all = sum(i["avg_prep_mins"] for i in items) / len(items) if items else 0
    bottlenecks = []
    for item in items:
        avg_mins = round(item["avg_prep_mins"] or 0, 1)
        if avg_mins > avg_all * 1.3 and item["order_count"] >= 3:
            bottlenecks.append({
                "item_name": item["_id"],
                "avg_prep_minutes": avg_mins,
                "order_count": item["order_count"],
                "total_qty": item["total_qty"],
                "severity": "high" if avg_mins > avg_all * 2 else "medium",
            })

    # Generate LLM suggestions if bottlenecks found
    summary = f"{len(bottlenecks)} bottleneck(s) detected in last 7 days"
    suggestions = []
    if bottlenecks and settings.anthropic_api_key:
        try:
            client = AsyncAnthropic(api_key=settings.anthropic_api_key)
            prompt = (
                f"Kitchen bottlenecks:\n{json.dumps(bottlenecks[:5], default=str)}\n"
                f"Average prep time across all items: {round(avg_all, 1)} mins.\n"
                f"Suggest 2-3 actionable fixes. Return JSON: "
                f'[{{"item": "...", "suggestion": "...", "impact": "high|medium"}}]'
            )
            resp = await client.messages.create(
                model=settings.primary_model,
                max_tokens=300,
                messages=[{"role": "user", "content": prompt}],
            )
            text = resp.content[0].text
            match = re.search(r"\[.*\]", text, re.DOTALL)
            if match:
                suggestions = json.loads(match.group(0))
        except Exception as e:
            log.warning("bottleneck_llm_failed", error=str(e)[:80])

    return {
        "bottlenecks": bottlenecks,
        "suggestions": suggestions,
        "avg_prep_minutes": round(avg_all, 1),
        "summary": summary,
    }


async def sequence_orders(restaurant_id: str, order_ids: list[str]) -> dict:
    """Suggest optimal kitchen order sequence based on prep complexity and wait time."""
    db = _get_db()
    if db is None:
        return {"sequence": order_ids, "rationale": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    orders_col = db["orders"]

    # Fetch the orders
    oid_filter = []
    for oid in order_ids:
        try:
            oid_filter.append(ObjectId(oid))
        except Exception:
            pass

    if not oid_filter:
        return {"sequence": order_ids, "rationale": "No valid order IDs"}

    orders = await orders_col.find(
        {"_id": {"$in": oid_filter}, "restaurantId": rid},
        {"_id": 1, "items": 1, "createdAt": 1, "orderNumber": 1},
    ).to_list(length=50)

    if len(orders) <= 1:
        return {"sequence": order_ids, "rationale": "Single or no orders — no sequencing needed"}

    # Simple heuristic: prioritize by wait time (oldest first) weighted by item count
    now = datetime.now(timezone.utc).replace(tzinfo=None)

    # Fetch prepTime from menu items
    menu_col = db["menuitems"]
    all_menu_ids = set()
    for o in orders:
        for item in o.get("items", []):
            mid = item.get("menuItemId")
            if mid:
                all_menu_ids.add(mid)

    prep_times = {}
    if all_menu_ids:
        menu_items = await menu_col.find(
            {"_id": {"$in": list(all_menu_ids)}},
            {"_id": 1, "prepTime": 1},
        ).to_list(length=200)
        prep_times = {str(m["_id"]): m.get("prepTime", 10) for m in menu_items}

    scored = []
    for o in orders:
        wait_mins = (now - o["createdAt"]).total_seconds() / 60 if o.get("createdAt") else 0
        item_count = sum(i.get("quantity", 1) for i in (o.get("items") or []))

        # Quick-win bonus: all items have prepTime < 5 min
        item_prep_times = [prep_times.get(str(i.get("menuItemId", "")), 10) for i in (o.get("items") or [])]
        all_quick = all(pt < 5 for pt in item_prep_times) if item_prep_times else False
        quick_bonus = 5 if all_quick else 0

        score = wait_mins * 2 + (10 - min(item_count, 10)) + quick_bonus
        scored.append({
            "order_id": str(o["_id"]),
            "order_number": o.get("orderNumber", ""),
            "wait_minutes": round(wait_mins, 1),
            "item_count": item_count,
            "avg_prep_time": round(sum(item_prep_times) / len(item_prep_times), 1) if item_prep_times else 10,
            "quick_win": all_quick,
            "score": round(score, 1),
        })

    scored.sort(key=lambda x: x["score"], reverse=True)
    return {
        "sequence": [s["order_id"] for s in scored],
        "details": scored,
        "rationale": "Prioritized by wait time and item complexity (quick wins first)",
    }


async def get_kitchen_health(restaurant_id: str) -> dict:
    """Real-time kitchen health: queue depth, avg wait, overdue, station load."""
    db = _get_db()
    if db is None:
        return {"status": "unknown", "summary": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    orders_col = db["orders"]
    restaurants_col = db["restaurants"]

    now = datetime.now(timezone.utc).replace(tzinfo=None)

    # Fetch active orders
    active = await orders_col.find(
        {"restaurantId": rid, "status": {"$in": ["received", "preparing", "ready"]}},
        {"_id": 1, "status": 1, "createdAt": 1, "estimatedTime": 1, "readyAt": 1, "items": 1},
    ).to_list(length=200)

    received = [o for o in active if o["status"] == "received"]
    preparing = [o for o in active if o["status"] == "preparing"]
    ready = [o for o in active if o["status"] == "ready"]

    queue_depth = len(received) + len(preparing)

    # Avg wait for in-progress orders
    wait_minutes = []
    overdue_orders = []
    for o in received + preparing:
        wait = (now - o["createdAt"]).total_seconds() / 60 if o.get("createdAt") else 0
        wait_minutes.append(wait)
        eta = o.get("estimatedTime") or 15
        if wait > eta:
            overdue_orders.append(o.get("_id"))

    avg_wait = round(sum(wait_minutes) / len(wait_minutes), 1) if wait_minutes else 0

    # Throughput: orders that reached ready in last hour
    one_hour_ago = now - timedelta(hours=1)
    prepared_last_hour = await orders_col.count_documents({
        "restaurantId": rid,
        "readyAt": {"$gte": one_hour_ago},
        "status": {"$in": ["ready", "served", "delivered"]},
    })

    # Station load
    restaurant = await restaurants_col.find_one(
        {"_id": rid},
        {"settings.kitchen.stations": 1},
    )
    stations = (restaurant or {}).get("settings", {}).get("kitchen", {}).get("stations", [])
    station_load = []
    for s in stations:
        courses = s.get("courseOrders", [])
        chef_count = s.get("chefCount", 2)
        active_count = 0
        for o in received + preparing:
            for item in o.get("items", []):
                if item.get("courseOrder") in courses:
                    active_count += 1
                    break
        utilization = round(active_count / max(chef_count, 1), 2)
        station_load.append({
            "station": s.get("name", "Unknown"),
            "active": active_count,
            "chefCount": chef_count,
            "utilization": utilization,
        })

    # Status classification
    has_overdue = len(overdue_orders) > 0
    high_util = any(s["utilization"] > 2.0 for s in station_load)
    med_util = any(s["utilization"] > 1.0 for s in station_load)

    if has_overdue or avg_wait > 20 or high_util:
        status = "overloaded"
    elif avg_wait > 10 or med_util:
        status = "busy"
    else:
        status = "healthy"

    return {
        "queueDepth": queue_depth,
        "avgWaitMinutes": avg_wait,
        "overdueCount": len(overdue_orders),
        "preparedInLastHour": prepared_last_hour,
        "throughputPerHour": prepared_last_hour,
        "stationLoad": station_load,
        "status": status,
        "received": len(received),
        "preparing": len(preparing),
        "ready": len(ready),
    }


async def get_kitchen_sla(restaurant_id: str) -> dict:
    """Kitchen SLA: avg prep time by hour/station/item, breach rate, trend, cached AI summary."""
    db = _get_db()
    if db is None:
        return {"summary": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    orders_col = db["orders"]
    restaurants_col = db["restaurants"]
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    since_7d = now - timedelta(days=7)
    since_14d = now - timedelta(days=14)

    # Completed orders last 7 days
    pipeline_7d = [
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": since_7d},
            "status": {"$in": ["served", "delivered", "ready"]},
            "readyAt": {"$exists": True},
        }},
        {"$addFields": {
            "prepMins": {"$divide": [{"$subtract": ["$readyAt", "$createdAt"]}, 60000]},
            "istHour": {"$mod": [{"$add": [{"$hour": "$createdAt"}, 5, {"$cond": [{"$gte": [{"$minute": "$createdAt"}, 30]}, 1, 0]}]}, 24]},
        }},
    ]

    raw = await orders_col.aggregate(pipeline_7d).to_list(length=5000)
    if not raw:
        return {"avgPrepMinutes": 0, "totalOrders": 0, "summary": "Not enough data"}

    total_orders = len(raw)
    avg_all = sum(o["prepMins"] for o in raw) / total_orders

    # By hour (IST)
    by_hour: dict = {}
    for o in raw:
        h = o.get("istHour", 0)
        by_hour.setdefault(h, []).append(o["prepMins"])
    avg_by_hour = [{"hour": h, "avg": round(sum(v) / len(v), 1), "orderCount": len(v)} for h, v in sorted(by_hour.items())]

    # By item
    by_item: dict = {}
    for o in raw:
        for item in o.get("items", []):
            name = item.get("name", "Unknown")
            by_item.setdefault(name, []).append(o["prepMins"])
    avg_by_item = sorted(
        [{"item": k, "avg": round(sum(v) / len(v), 1), "count": len(v)} for k, v in by_item.items()],
        key=lambda x: x["avg"], reverse=True,
    )[:15]

    # SLA breaches
    breaches = sum(1 for o in raw if o["prepMins"] > (o.get("estimatedTime") or 15))
    breach_rate = round(breaches / total_orders, 2) if total_orders else 0

    # Trend: this week vs previous week
    prev_raw = await orders_col.aggregate([
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": since_14d, "$lt": since_7d},
            "status": {"$in": ["served", "delivered", "ready"]},
            "readyAt": {"$exists": True},
        }},
        {"$addFields": {"prepMins": {"$divide": [{"$subtract": ["$readyAt", "$createdAt"]}, 60000]}}},
    ]).to_list(length=5000)
    prev_avg = sum(o["prepMins"] for o in prev_raw) / len(prev_raw) if prev_raw else avg_all
    trend_delta = round(avg_all - prev_avg, 1)
    trend = "improving" if trend_delta < -1 else "declining" if trend_delta > 1 else "stable"

    # Station load (map courseOrder → station)
    restaurant = await restaurants_col.find_one({"_id": rid}, {"settings.kitchen.stations": 1})
    stations = (restaurant or {}).get("settings", {}).get("kitchen", {}).get("stations", [])
    course_to_station = {}
    for s in stations:
        for c in s.get("courseOrders", []):
            course_to_station[c] = s.get("name", "Unknown")
    by_station: dict = {}
    for o in raw:
        for item in o.get("items", []):
            sname = course_to_station.get(item.get("courseOrder"), "Unassigned")
            by_station.setdefault(sname, []).append(o["prepMins"])
    avg_by_station = [{"station": k, "avg": round(sum(v) / len(v), 1), "orderCount": len(v)} for k, v in sorted(by_station.items())]

    # Cached AI summary (once per day)
    ai_summary = None
    cache_col = db.get_collection("brain_kitchen_sla_cache")
    today_str = now.strftime("%Y-%m-%d")
    cached = await cache_col.find_one({"restaurantId": rid, "date": today_str})
    if cached:
        ai_summary = cached.get("summary")
    else:
        try:
            if settings.anthropic_api_key:
                client = AsyncAnthropic(api_key=settings.anthropic_api_key)
                prompt = (
                    f"Kitchen SLA for a restaurant:\n"
                    f"Avg prep: {round(avg_all, 1)} min (prev week: {round(prev_avg, 1)} min)\n"
                    f"SLA breach rate: {breach_rate*100:.0f}%\n"
                    f"Top slow items: {json.dumps(avg_by_item[:5], default=str)}\n"
                    f"Station averages: {json.dumps(avg_by_station, default=str)}\n"
                    f"Write a 2-sentence summary for the restaurant owner. Be specific and actionable."
                )
                resp = await client.messages.create(
                    model=settings.primary_model,
                    max_tokens=150,
                    messages=[{"role": "user", "content": prompt}],
                )
                ai_summary = resp.content[0].text.strip()
                await cache_col.update_one(
                    {"restaurantId": rid, "date": today_str},
                    {"$set": {"summary": ai_summary, "createdAt": now}},
                    upsert=True,
                )
        except Exception as e:
            log.warning("sla_summary_failed", error=str(e)[:80])

    return {
        "avgPrepMinutes": round(avg_all, 1),
        "avgPrepByHour": avg_by_hour,
        "avgPrepByStation": avg_by_station,
        "avgPrepByItem": avg_by_item,
        "slaBreaches": breaches,
        "slaBreachRate": breach_rate,
        "totalOrders": total_orders,
        "trend": trend,
        "trendDelta": trend_delta,
        "aiSummary": ai_summary,
    }
