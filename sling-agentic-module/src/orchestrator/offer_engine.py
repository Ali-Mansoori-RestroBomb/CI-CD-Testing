"""Unified offer suggestions — expiring stock, slow-selling items, and dead hours."""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone

import structlog
from anthropic import AsyncAnthropic

from src.orchestrator.tz_util import get_business_tz
from src.orchestrator.inventory_source import V2, inventory_source
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings

log = structlog.get_logger()


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(r):
    try:
        return ObjectId(r) if len(str(r)) == 24 else r
    except Exception:
        return r


def _naive_utc():
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def _check_expiring_stock_trigger(restaurant_id: str) -> tuple[list[dict], dict]:
    """Menu items linked to ingredients expiring within 3 days.
    Falls back to matching ingredient names against menu item names if no recipes exist.
    Returns (items, context) where context describes the expiring ingredients."""
    db = _get_db()
    if db is None:
        return [], {}
    rid = _parse_rid(restaurant_id)
    now = _naive_utc()
    cutoff = now + timedelta(days=3)

    src = await inventory_source(db, restaurant_id)
    is_v2 = src is V2
    ing_coll = db[src["ingredients"]]
    expiring = await ing_coll.find(
        {
            "restaurantId": rid,
            "expiryDate": {"$exists": True, "$ne": None, "$lte": cutoff},
        },
        {"_id": 1, "name": 1, "expiryDate": 1},
    ).to_list(length=40)

    if not expiring:
        return [], {}

    # Build context (days_to_expiry per ingredient)
    expiring_stats = []
    for i in expiring:
        exp = i.get("expiryDate")
        days = None
        if exp:
            days = int((exp - now).total_seconds() // 86400)
        expiring_stats.append({"name": i.get("name", ""), "days_to_expiry": days})
    expiring_stats.sort(key=lambda x: (x["days_to_expiry"] is None, x["days_to_expiry"] or 0))
    context = {
        "expiring_count": len(expiring),
        "expiring_soonest": expiring_stats[:3],
    }

    # Try recipe-based linking first
    exp_ids = [i["_id"] for i in expiring]
    recipe_coll = db[src["recipes"]]
    if is_v2:
        recipes = await recipe_coll.find(
            {"restaurantId": rid, "scope": "item", "lines.ingredientId": {"$in": exp_ids}},
            {"match": 1},
        ).to_list(length=80)
        menu_item_ids = list(
            {ObjectId(r["match"]) for r in recipes if r.get("match") and ObjectId.is_valid(r["match"])}
        )
    else:
        recipes = await recipe_coll.find(
            {"restaurantId": rid, "ingredients.ingredientId": {"$in": exp_ids}},
            {"menuItemId": 1},
        ).to_list(length=80)
        menu_item_ids = list({r["menuItemId"] for r in recipes if r.get("menuItemId")})
    menu_coll = db["menuitems"]

    if menu_item_ids:
        items = await menu_coll.find(
            {"_id": {"$in": menu_item_ids}, "isAvailable": {"$ne": False}},
            {"name": 1, "price": 1},
        ).to_list(length=30)
        return [
            {"id": str(i["_id"]), "name": i.get("name") or "", "price": float(i.get("price") or 0)}
            for i in items
        ], context

    # Fallback: fuzzy match ingredient names against menu item names
    exp_names = [i.get("name", "").lower().split()[0] for i in expiring if i.get("name")]
    exp_names = [n for n in exp_names if len(n) >= 3]
    if not exp_names:
        # No recipe links and no usable names — return ingredients directly as suggestions
        return [
            {"id": str(i["_id"]), "name": i.get("name") or "", "price": 0}
            for i in expiring[:5]
        ], context
    regex_pattern = "|".join(re.escape(n) for n in exp_names[:10])
    items = await menu_coll.find(
        {
            "restaurantId": rid,
            "isAvailable": {"$ne": False},
            "name": {"$regex": regex_pattern, "$options": "i"},
        },
        {"name": 1, "price": 1},
    ).to_list(length=20)

    if items:
        return [
            {"id": str(i["_id"]), "name": i.get("name") or "", "price": float(i.get("price") or 0)}
            for i in items[:8]
        ], context

    # Last resort: return the expiring ingredients themselves
    return [
        {"id": str(i["_id"]), "name": i.get("name") or "", "price": 0}
        for i in expiring[:5]
    ], context


async def _check_slow_items_trigger(restaurant_id: str) -> tuple[list[dict], dict]:
    """Items with low volume this week but decent volume over last 30 days.
    Returns (items, context) where context contains week_qty/month_qty per item."""
    db = _get_db()
    if db is None:
        return [], {}
    rid = _parse_rid(restaurant_id)
    week_ago = _naive_utc() - timedelta(days=7)
    month_ago = _naive_utc() - timedelta(days=30)

    pipeline_week = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": week_ago},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$unwind": "$items"},
        {
            "$group": {
                "_id": "$items.menuItemId",
                "name": {"$first": "$items.name"},
                "week_qty": {"$sum": "$items.quantity"},
            }
        },
        {"$match": {"week_qty": {"$lt": 3}}},
    ]
    pipeline_month = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": month_ago},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.menuItemId", "month_qty": {"$sum": "$items.quantity"}}},
        {"$match": {"month_qty": {"$gte": 5}}},
    ]
    coll = db["orders"]
    week_results = await coll.aggregate(pipeline_week).to_list(length=80)
    month_results = await coll.aggregate(pipeline_month).to_list(length=80)

    week_ids = {str(r["_id"]) for r in week_results if r.get("_id") is not None}
    month_ids = {str(r["_id"]) for r in month_results if r.get("_id") is not None}
    slow_ids = week_ids & month_ids

    slow_week = {str(r["_id"]): r for r in week_results if r.get("_id") is not None}
    slow_month = {str(r["_id"]): r for r in month_results if r.get("_id") is not None}
    out = []
    for iid in slow_ids:
        row = slow_week.get(iid)
        if not row:
            continue
        wk = int(row.get("week_qty") or 0)
        mo = int(slow_month.get(iid, {}).get("month_qty") or 0)
        out.append(
            {
                "id": iid,
                "name": row.get("name") or "",
                "week_qty": wk,
                "month_qty": mo,
            }
        )
    # Sort by largest gap (month heavy, week light)
    out.sort(key=lambda r: (r["month_qty"] - r["week_qty"]), reverse=True)
    context = {
        "top": [{"name": r["name"], "week_qty": r["week_qty"], "month_qty": r["month_qty"]} for r in out[:3]],
    }
    return out[:8], context


async def _check_dead_hours_trigger(restaurant_id: str) -> tuple[list[dict], dict]:
    """Detect low-traffic hours and suggest popular items to push during those slots.
    Returns (items, context) where context includes hourly chart data + averages."""
    db = _get_db()
    if db is None:
        return [], {}
    rid = _parse_rid(restaurant_id)
    tz = await get_business_tz(db, restaurant_id)
    week_ago = _naive_utc() - timedelta(days=7)

    # Aggregate order counts by hour over last 7 days
    pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": week_ago},
                "internal.isInternal": {"$ne": True},
            }
        },
        {
            "$group": {
                "_id": {"$hour": {"date": "$createdAt", "timezone": tz}},
                "count": {"$sum": 1},
                "revenue": {"$sum": "$total"},
            }
        },
        {"$sort": {"_id": 1}},
    ]
    coll = db["orders"]
    hourly = await coll.aggregate(pipeline).to_list(length=24)
    if len(hourly) < 3:
        return [], {}

    counts = [h["count"] for h in hourly]
    avg_count = sum(counts) / len(counts)
    peak_hour = max(hourly, key=lambda h: h["count"])
    dead_hours = [h for h in hourly if h["count"] < avg_count * 0.5]
    if not dead_hours:
        return [], {}

    dead_hour_labels = [f"{h['_id']:02d}:00-{h['_id']+1:02d}:00" for h in dead_hours[:3]]
    dead_avg = sum(h["count"] for h in dead_hours) / len(dead_hours)

    # Avg order value over the week (for projected impact)
    total_orders = sum(counts)
    total_revenue = sum(float(h.get("revenue") or 0) for h in hourly)
    avg_order_value = (total_revenue / total_orders) if total_orders else 0

    # Get popular items to push during dead hours
    pop_pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": week_ago},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$unwind": "$items"},
        {
            "$group": {
                "_id": "$items.menuItemId",
                "name": {"$first": "$items.name"},
                "qty": {"$sum": "$items.quantity"},
            }
        },
        {"$sort": {"qty": -1}},
        {"$limit": 5},
    ]
    popular = await coll.aggregate(pop_pipeline).to_list(length=5)
    if not popular:
        return [], {}

    dead_ids = {h["_id"] for h in dead_hours}
    hour_chart = [
        {"hour": h["_id"], "count": h["count"], "dead": h["_id"] in dead_ids}
        for h in hourly
    ]
    context = {
        "dead_hour_labels": dead_hour_labels,
        "dead_avg": round(dead_avg, 1),
        "avg": round(avg_count, 1),
        "peak_hour": peak_hour["_id"],
        "peak_count": peak_hour["count"],
        "avg_order_value": round(avg_order_value, 0),
        "hours": hour_chart,
    }
    items = [
        {
            "id": str(p["_id"]),
            "name": p.get("name") or "",
            "dead_hours": dead_hour_labels,
        }
        for p in popular[:3]
    ]
    return items, context


def _fallback_params(trigger: str, items: list[dict]) -> dict:
    discount = 22 if trigger == "expiring_stock" else 15 if trigger == "dead_hours" else 18
    duration = 480 if trigger != "dead_hours" else 180
    ids = [i["id"] for i in items[:3]]
    return {
        "label": "Limited-time special"[:40],
        "type": "percentage",
        "value": discount,
        "item_ids": ids,
        "trigger": trigger,
        "duration_minutes": duration,
    }


async def _generate_offer_params(
    trigger: str,
    items: list[dict],
    restaurant_name: str,
) -> dict:
    if not items:
        return {}

    if not settings.anthropic_api_key:
        return _fallback_params(trigger, items)

    item_list = "\n".join(f"- {i.get('name', '')}" for i in items[:5])
    trigger_context = {
        "expiring_stock": "ingredients for these dishes expire within a few days; move stock",
        "slow_items": "these dishes sold well last month but are slow this week",
        "dead_hours": "these popular items should be promoted during low-traffic hours to drive footfall",
    }.get(trigger, "")

    prompt = f"""Restaurant: {restaurant_name}
Situation: {trigger_context}
Items to promote:
{item_list}

Create one time-limited discount offer. Output JSON only (no markdown fences):
{{"label": "...", "type": "percentage"|"fixed", "value": <number>, "duration_hours": <1-8>, "whatsapp_teaser": "..."}}

Rules: label max 40 chars. If type is percentage, value 15-30. If fixed, value 20-60 (rupees off). whatsapp_teaser max 80 chars."""

    try:
        client_h = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client_h.messages.create(
            model=settings.primary_model,
            max_tokens=220,
            messages=[{"role": "user", "content": prompt}],
        )
        raw = "".join(b.text for b in resp.content if hasattr(b, "text"))
        raw = raw.strip()
        if raw.startswith("```"):
            raw = re.sub(r"^```(?:json)?\s*", "", raw)
            raw = re.sub(r"\s*```$", "", raw)
        parsed = json.loads(raw)
        otype = parsed.get("type", "percentage")
        if otype not in ("percentage", "fixed"):
            otype = "percentage"
        val = int(parsed.get("value", 20))
        if otype == "percentage":
            val = max(15, min(30, val))
        else:
            val = max(20, min(60, val))
        hours = int(parsed.get("duration_hours", 4))
        hours = max(1, min(8, hours))
        label = str(parsed.get("label", "Special offer"))[:40]
        return {
            "label": label,
            "type": otype,
            "value": val,
            "item_ids": [i["id"] for i in items[:3]],
            "trigger": trigger,
            "duration_minutes": hours * 60,
            "whatsapp_teaser": str(parsed.get("whatsapp_teaser", ""))[:80],
        }
    except Exception as e:
        log.warning("offer_engine_llm_error", error=str(e))
        return _fallback_params(trigger, items)


def _enrich_suggestion(
    trigger: str,
    items: list[dict],
    context: dict,
    params: dict,
) -> dict:
    """Attach target_items, reason, projected_impact, and stats to a suggestion."""
    discount_pct = params["value"] if params.get("type") == "percentage" else 20
    # whatsapp_teaser is intentionally kept in the payload so the Node proxy
    # passes it to the dashboard client (Gap #5b).
    target_items = [i.get("name", "") for i in items[:3] if i.get("name")]
    reason = ""
    impact_inr = 0
    impact_label = ""
    stats: dict = {}
    sub_reasons: list[str] = []

    if trigger == "dead_hours":
        dead_labels = context.get("dead_hour_labels", []) or []
        avg = context.get("avg") or 0
        dead_avg = context.get("dead_avg") or 0
        peak_count = context.get("peak_count") or 0
        aov = context.get("avg_order_value") or 0
        if dead_labels and avg:
            first = dead_labels[0]
            reason = (
                f"{first} averages {dead_avg} orders vs peak of {peak_count}/hr "
                f"— push traffic with a {int(discount_pct)}% nudge."
            )
            sub_reasons = [
                f"Avg across the day: {avg} orders/hr",
                f"Dead-hour average: {dead_avg} orders/hr",
                f"Peak hour ({context.get('peak_hour', 0):02d}:00): {peak_count} orders",
            ]
        # Projected: assume 30% lift × dead-hour gap × avg order value × duration window (days = 7)
        gap = max(0, avg - dead_avg)
        impact_inr = int(gap * aov * 0.30 * 7 * len(dead_labels or [1]))
        impact_label = "estimated weekly recovery at this discount"
        stats = {
            "kind": "hourly_traffic",
            "avg": avg,
            "dead_avg": dead_avg,
            "peak_count": peak_count,
            "hours": context.get("hours", []),
        }

    elif trigger == "slow_items":
        top = context.get("top", []) or []
        if top:
            parts = [f"{t['name']}: {t['week_qty']} this week vs {t['month_qty']} last month" for t in top[:2]]
            reason = "Sold strong last month, stalled this week — " + "; ".join(parts) + "."
            sub_reasons = [
                f"{t['name']} · week {t['week_qty']} / month {t['month_qty']}" for t in top[:3]
            ]
        # Assume average price ~₹250, recover half the month-vs-week gap per item, apply discount
        total_gap = sum(max(0, (t.get("month_qty") or 0) - (t.get("week_qty") or 0) * 4) for t in top)
        impact_inr = int(total_gap * 250 * (1 - discount_pct / 100) * 0.5)
        impact_label = "estimated recovered sales over 30 days"
        stats = {"kind": "slow_items", "top": top}

    elif trigger == "expiring_stock":
        soonest = context.get("expiring_soonest", []) or []
        count = context.get("expiring_count") or 0
        if soonest:
            parts = []
            for s in soonest[:2]:
                d = s.get("days_to_expiry")
                if d is None:
                    parts.append(f"{s['name']} expiring soon")
                elif d < 0:
                    parts.append(f"{s['name']} already past expiry")
                elif d == 0:
                    parts.append(f"{s['name']} expires today")
                else:
                    parts.append(f"{s['name']} expires in {d}d")
            reason = (
                f"{count} ingredient{'s' if count != 1 else ''} at risk — "
                + ", ".join(parts)
                + ". Move stock before waste."
            )
            sub_reasons = []
            for s in soonest[:4]:
                d = s.get("days_to_expiry")
                label = (
                    "past expiry" if (d is not None and d < 0)
                    else "expires today" if d == 0
                    else f"{d} days left" if d is not None else "expiry unknown"
                )
                sub_reasons.append(f"{s['name']} · {label}")
        # Projected: count × ₹180 average ingredient waste-avoidance value
        impact_inr = int(count * 180)
        impact_label = "estimated waste prevention"
        stats = {"kind": "expiring", "soonest": soonest, "count": count}

    out = dict(params)
    out["target_items"] = target_items
    out["reason"] = reason
    out["sub_reasons"] = sub_reasons
    out["projected_impact_inr"] = impact_inr
    out["projected_impact_label"] = impact_label
    out["stats"] = stats
    return out


async def generate_offer_suggestions(restaurant_id: str) -> list[dict]:
    """Return suggestion dicts for dashboard (not persisted)."""
    db = _get_db()
    restaurant_name = "your restaurant"
    if db is not None:
        r = await db["restaurants"].find_one({"_id": _parse_rid(restaurant_id)}, {"name": 1})
        if r:
            restaurant_name = r.get("name") or restaurant_name

    suggestions: list[dict] = []

    expiring_items, expiring_ctx = await _check_expiring_stock_trigger(restaurant_id)
    if expiring_items:
        params = await _generate_offer_params("expiring_stock", expiring_items, restaurant_name)
        if params:
            enriched = _enrich_suggestion("expiring_stock", expiring_items, expiring_ctx, params)
            suggestions.append(
                {
                    **enriched,
                    "trigger_label": "Expiring stock",
                    "urgency": "high",
                }
            )

    slow_items, slow_ctx = await _check_slow_items_trigger(restaurant_id)
    if slow_items:
        params = await _generate_offer_params("slow_items", slow_items, restaurant_name)
        if params:
            enriched = _enrich_suggestion("slow_items", slow_items, slow_ctx, params)
            suggestions.append(
                {
                    **enriched,
                    "trigger_label": "Slow items",
                    "urgency": "medium",
                }
            )

    dead_hour_items, dead_ctx = await _check_dead_hours_trigger(restaurant_id)
    if dead_hour_items:
        dead_hours_label = ", ".join(dead_hour_items[0].get("dead_hours", [])[:3])
        params = await _generate_offer_params("dead_hours", dead_hour_items, restaurant_name)
        if params:
            params["description"] = f"Low traffic hours: {dead_hours_label}" if dead_hours_label else None
            enriched = _enrich_suggestion("dead_hours", dead_hour_items, dead_ctx, params)
            suggestions.append(
                {
                    **enriched,
                    "trigger_label": "Dead hours",
                    "urgency": "low",
                }
            )

    return suggestions
