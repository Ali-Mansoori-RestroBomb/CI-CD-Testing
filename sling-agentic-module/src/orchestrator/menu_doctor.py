"""Menu Doctor — Star / Workhorse / Puzzle / Dog quadrants + AI insights (Puzzle/Dog)."""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta

import httpx
import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings
from src.orchestrator.inventory_source import is_inventory_v2
from src.services.supabase_client import get_connection
from src.tools.owner_tools import TOOL_TIMEOUT_SECONDS, _internal_headers

log = structlog.get_logger()

QUADRANT_DESCRIPTIONS = {
    "star": "High sales + high margin. Protect and promote.",
    "workhorse": "High sales + low margin. Reduce cost or add upsells.",
    "puzzle": "Low sales + high margin. Fix visibility — photo, placement.",
    "dog": "Low sales + low margin. Reconsider or remove.",
}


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


async def _get_dish_stats(restaurant_id: str, days: int = 30) -> list[dict]:
    """Per-dish: name, total_qty, total_revenue from last N days (served/delivered)."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return []

    since = datetime.utcnow() - timedelta(days=days)
    pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": since},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$unwind": "$items"},
        {
            "$group": {
                "_id": {"$ifNull": ["$items.menuItemId", "$items.name"]},
                "name": {"$first": "$items.name"},
                "total_qty": {"$sum": {"$toInt": {"$ifNull": ["$items.quantity", 0]}}},
                "total_revenue": {
                    "$sum": {
                        "$multiply": [
                            {"$toDouble": {"$ifNull": ["$items.price", 0]}},
                            {"$toInt": {"$ifNull": ["$items.quantity", 0]}},
                        ]
                    }
                },
            }
        },
    ]
    coll = db["orders"]
    rows = await coll.aggregate(pipeline).to_list(length=500)
    out = []
    for r in rows:
        if r.get("_id") is None:
            continue
        out.append(r)
    return out


async def _get_v2_dish_costs(restaurant_id: str) -> dict[str, float]:
    """menuItemId str -> cost, from Node's internal dish-costs endpoint (v2 outlets).
    Fail-soft: any HTTP failure or non-200 -> {} (logged), same as an empty legacy result."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/dish-costs"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.get(url, headers=_internal_headers())
            if resp.status_code == 200:
                data = resp.json()
                return {str(k): float(v) for k, v in (data.get("costs") or {}).items()}
            log.warning("menu_doctor_dish_costs_failed", status=resp.status_code)
            return {}
    except Exception as e:
        log.warning("menu_doctor_dish_costs_error", error=str(e))
        return {}


async def _get_recipe_costs(restaurant_id: str) -> dict[str, float]:
    """menuItemId str -> cost. v2 outlets: Node dish-costs endpoint. Legacy: recipes.calculatedCost."""
    db = _get_db()
    if db is None:
        return {}
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return {}

    if await is_inventory_v2(db, restaurant_id):
        return await _get_v2_dish_costs(restaurant_id)

    coll = db["recipes"]
    recipes = await coll.find(
        {"restaurantId": rid, "calculatedCost": {"$exists": True, "$gt": 0}},
        {"menuItemId": 1, "calculatedCost": 1},
    ).to_list(length=500)
    result: dict[str, float] = {}
    for r in recipes:
        mid = r.get("menuItemId")
        if mid is None:
            continue
        result[str(mid)] = float(r.get("calculatedCost") or 0)
    return result


def _classify_dishes(dish_stats: list[dict], cost_map: dict[str, float]) -> dict[str, list[dict]]:
    """Classify into star / workhorse / puzzle / dog."""
    if not dish_stats:
        return {"star": [], "workhorse": [], "puzzle": [], "dog": []}

    total_qty_all = sum(int(d.get("total_qty") or 0) for d in dish_stats)
    avg_qty = total_qty_all / len(dish_stats) if dish_stats else 0

    margins: list[float] = []
    for d in dish_stats:
        did_raw = d["_id"]
        did = str(did_raw) if did_raw is not None else str(d.get("name") or "")
        cost = cost_map.get(did, 0.0)
        qty = int(d.get("total_qty") or 0)
        rev = float(d.get("total_revenue") or 0)
        revenue_per_unit = rev / qty if qty > 0 else 0.0
        margin_pct = ((revenue_per_unit - cost) / revenue_per_unit * 100) if revenue_per_unit > 0 else 0.0
        d["cost"] = cost
        d["margin_pct"] = round(margin_pct, 1)
        margins.append(margin_pct)

    avg_margin = sum(margins) / len(margins) if margins else 40.0

    quadrants: dict[str, list[dict]] = {"star": [], "workhorse": [], "puzzle": [], "dog": []}
    for d in dish_stats:
        did_raw = d["_id"]
        did = str(did_raw) if did_raw is not None else str(d.get("name") or "unknown")
        high_pop = int(d.get("total_qty") or 0) >= avg_qty
        high_margin = float(d.get("margin_pct") or 0) >= avg_margin
        if high_pop and high_margin:
            q = "star"
        elif high_pop and not high_margin:
            q = "workhorse"
        elif not high_pop and high_margin:
            q = "puzzle"
        else:
            q = "dog"
        quadrants[q].append(
            {
                "id": did,
                "name": d.get("name") or "Item",
                "qty": int(d.get("total_qty") or 0),
                "revenue": round(float(d.get("total_revenue") or 0), 2),
                "margin_pct": d["margin_pct"],
                "quadrant": q,
            }
        )

    for q in quadrants:
        quadrants[q].sort(key=lambda x: x["revenue"], reverse=True)

    return quadrants


def _parse_llm_insights_json(raw: str) -> dict[str, str]:
    s = raw.strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s, flags=re.IGNORECASE)
        s = re.sub(r"\s*```\s*$", "", s)
    try:
        data = json.loads(s)
        if isinstance(data, dict):
            return {str(k): str(v).strip() for k, v in data.items() if v is not None}
    except json.JSONDecodeError:
        log.warning("menu_doctor_insights_json_parse_failed", sample=s[:200])
    return {}


async def _generate_insights(restaurant_name: str, quadrants: dict) -> dict[str, str]:
    """One-line actions for Puzzle + Dog; keys = dish ids."""
    if not settings.anthropic_api_key:
        return {}

    puzzle_dogs: list[dict] = [d for q in ("puzzle", "dog") for d in quadrants.get(q, [])]
    if not puzzle_dogs:
        return {}

    dish_list = "\n".join(
        f'- id="{d["id"]}" name="{d["name"]}" quadrant={d["quadrant"]} qty={d["qty"]} margin={d["margin_pct"]}%'
        for d in puzzle_dogs[:15]
    )

    prompt = f"""You are a restaurant menu consultant for "{restaurant_name}".

Dishes needing attention (last 30 days):
{dish_list}

For each dish, output ONE short action (max 12 words) the owner can do this week.

Return JSON only, no markdown. Keys MUST be the exact "id" strings from the list above. Values are the action strings.
Example: {{"507f1f77bcf86cd799439011": "Add hero photo on menu top"}}

JSON object:"""

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model=settings.primary_model,
            max_tokens=500,
            messages=[{"role": "user", "content": prompt}],
        )
        raw = "".join(b.text for b in resp.content if hasattr(b, "text"))
        parsed = _parse_llm_insights_json(raw)
        out: dict[str, str] = {}
        allowed_ids = {d["id"] for d in puzzle_dogs}
        for k, v in parsed.items():
            if k in allowed_ids:
                out[k] = v
        return out
    except Exception as e:
        log.warning("menu_doctor_llm_error", error=str(e))
        return {}


async def _store_report(restaurant_id: str, report: dict) -> None:
    try:
        async with get_connection() as conn:
            if conn is None:
                return
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO menu_doctor_reports (restaurant_id, generated_at, content)
                    VALUES (%s, now(), %s::jsonb)
                    ON CONFLICT (restaurant_id) DO UPDATE SET
                        content = EXCLUDED.content,
                        generated_at = now()
                    """,
                    (restaurant_id, json.dumps(report)),
                )
    except Exception as e:
        log.warning("store_menu_doctor_failed", error=str(e))


async def _get_cached_report(restaurant_id: str) -> dict | None:
    try:
        async with get_connection() as conn:
            if conn is None:
                return None
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT content FROM menu_doctor_reports
                    WHERE restaurant_id = %s
                      AND generated_at > now() - interval '24 hours'
                    """,
                    (restaurant_id,),
                )
                row = await cur.fetchone()
                return row["content"] if row and row.get("content") else None
    except Exception as e:
        log.warning("get_menu_doctor_cache_failed", error=str(e))
        return None


def _empty_report(restaurant_name: str) -> dict:
    return {
        "restaurant_name": restaurant_name,
        "period_days": 30,
        "quadrant_descriptions": QUADRANT_DESCRIPTIONS,
        "quadrants": {"star": [], "workhorse": [], "puzzle": [], "dog": []},
        "summary": {
            "total_dishes": 0,
            "star_count": 0,
            "workhorse_count": 0,
            "puzzle_count": 0,
            "dog_count": 0,
        },
        "_empty": True,
    }


async def get_menu_doctor(restaurant_id: str, force_refresh: bool = False) -> dict:
    """
    Menu Doctor report for restaurant_id. Cache in Supabase 24h unless force_refresh.
    """
    if not force_refresh:
        cached = await _get_cached_report(restaurant_id)
        if cached:
            return cached

    db = _get_db()
    restaurant_name = "Your Restaurant"
    if db is not None:
        rid = _parse_rid(restaurant_id)
        if rid is not None:
            r = await db["restaurants"].find_one({"_id": rid}, {"name": 1})
            if r:
                restaurant_name = r.get("name", restaurant_name)

    dish_stats = await _get_dish_stats(restaurant_id, days=30)
    if not dish_stats:
        report = _empty_report(restaurant_name)
        await _store_report(restaurant_id, report)
        return report

    cost_map = await _get_recipe_costs(restaurant_id)
    quadrants = _classify_dishes(dish_stats, cost_map)
    insights = await _generate_insights(restaurant_name, quadrants)

    for q_dishes in quadrants.values():
        for d in q_dishes:
            d["ai_insight"] = insights.get(d["id"])

    report = {
        "restaurant_name": restaurant_name,
        "period_days": 30,
        "quadrant_descriptions": QUADRANT_DESCRIPTIONS,
        "quadrants": quadrants,
        "summary": {
            "total_dishes": sum(len(v) for v in quadrants.values()),
            "star_count": len(quadrants["star"]),
            "workhorse_count": len(quadrants["workhorse"]),
            "puzzle_count": len(quadrants["puzzle"]),
            "dog_count": len(quadrants["dog"]),
        },
    }

    await _store_report(restaurant_id, report)
    return report
