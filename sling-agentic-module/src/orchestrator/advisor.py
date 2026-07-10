"""Sling Advisor — composes cheap live signals into a ranked 'what needs you today' list.

Deterministic: signals from Mongo reads, warm Hinglish templates, no per-item LLM. Each item may
carry a one-tap action (a Phase-2 write tool + prefilled params) executed via /brain/ask/confirm.
"""

import asyncio
import math

import structlog

from src.awareness.profile import get_profile
from src.orchestrator.advice_ledger import review_and_record
from src.orchestrator.advisor_predictive import depletion_items, demand_forecast_items
from src.tools.owner_tools import query_inventory, query_orders

log = structlog.get_logger()


def _score(item: dict) -> float:
    impact = float(item.get("impact_inr") or 0)
    urgency = float(item.get("urgency") or 0.5)
    confidence = float(item.get("confidence") or 0.5)
    return math.log1p(max(0.0, impact)) * urgency * confidence


def _rank(items: list[dict], top_n: int = 5) -> list[dict]:
    for it in items:
        it["priority"] = round(_score(it), 4)
        u = float(it.get("urgency") or 0)
        it["severity"] = "high" if u >= 0.8 else "medium" if u >= 0.5 else "low"
    return sorted(items, key=lambda x: x["priority"], reverse=True)[:top_n]


async def _low_stock_items(restaurant_id: str) -> list[dict]:
    inv = await query_inventory(restaurant_id)
    items: list[dict] = []
    for ing in inv.get("ingredients", []):
        cur = ing.get("currentStock", 0) or 0
        mn = ing.get("minimumStock", 0) or 0
        if not ing.get("low") and cur > 0:
            continue
        out = cur <= 0
        topup = max(mn - cur, 1) if mn else max(1, -cur + 1)
        cur_s, mn_s = round(cur, 2), round(mn, 2)  # avoid float noise in the title
        items.append({
            "id": f"stock:{ing.get('id') or ing.get('name')}",
            "category": "stock",
            "title": (f"⚠️ {ing['name']} khatam ({cur_s} {ing.get('unit','')}) — reorder karo, warna dishes ruk jayengi"
                      if out else f"{ing['name']} kam hai ({cur_s}/{mn_s} {ing.get('unit','')}) — top up kar lo"),
            "impact_inr": 400 if out else 120,
            "urgency": 1.0 if out else 0.5,
            "confidence": 0.9,
            "action": {
                "label": f"Add {round(topup, 2)} {ing.get('unit','')} {ing['name']}",
                "tool": "tool_add_ingredient_stock",
                "params": {"restaurant_id": restaurant_id, "ingredient_id": ing.get("id", ""),
                           "quantity": round(topup, 2), "ingredient_name": ing["name"], "unit": ing.get("unit", "")},
            },
        })
    return items


async def _unpaid_item(restaurant_id: str) -> list[dict]:
    data = await query_orders(restaurant_id, payment_status="unpaid")
    n = int(data.get("unpaid_orders") or 0)
    amt = float(data.get("unpaid_amount") or 0)
    if n <= 0:
        return []
    return [{
        "id": "payments:unpaid",
        "category": "payments",
        "title": f"💸 {n} bill unpaid — ₹{round(amt)} pending. Follow up karo.",
        "impact_inr": amt,
        "urgency": 0.7,
        "confidence": 0.85,
        "action": None,  # info item for now (no write tool); a nudge tool lands later
    }]


async def _dead_hour_items(restaurant_id: str) -> list[dict]:
    data = await query_orders(restaurant_id, group_by="hour")
    groups = [g for g in data.get("orders_by_group", []) if g.get("orders", 0) > 0]
    if not groups:
        return []
    slowest = min(groups, key=lambda g: g.get("orders", 0))
    busiest = max(groups, key=lambda g: g.get("orders", 0))
    if slowest["orders"] * 3 > busiest["orders"]:   # only if genuinely dead vs peak
        return []
    hr = slowest.get("hour", "")
    return [{
        "id": f"dead_hour:{hr}",
        "category": "dead_hour",
        "title": f"🕐 {hr} ke aas-paas dead hour (sirf {slowest['orders']} orders) — ek offer se bharo",
        "impact_inr": float(busiest.get("revenue", 0)) * 0.15,
        "urgency": 0.4,
        "confidence": 0.6,
        "action": {
            "label": f"Create a {hr} happy-hour offer",
            "tool": "tool_create_offer",
            "params": {"restaurant_id": restaurant_id, "label": f"{hr} Special", "offer_type": "percentage", "value": 15},
        },
    }]


async def _menu_dog_items(restaurant_id: str) -> list[dict]:
    # Placeholder — menu_doctor composition lands in a follow-on; keep the interface stable.
    return []


async def _gather(coro):
    try:
        return await coro
    except Exception as e:
        log.warning("advisor_signal_failed", error=str(e))
        return []


async def _awareness_block(restaurant_id: str) -> dict | None:
    profile = await get_profile(restaurant_id)
    if not profile:
        return None
    ss = profile.get("spotSemantics") or {}
    peaks = (profile.get("rhythm") or {}).get("peakWindows") or []
    return {
        "kind": ss.get("kind"),
        "confidence": ss.get("confidence"),
        "summary": profile.get("summary"),
        "peak": peaks[0].get("start") if peaks else None,
    }


async def compute_advisor(restaurant_id: str) -> dict:
    results = await asyncio.gather(
        _gather(_low_stock_items(restaurant_id)),
        _gather(_unpaid_item(restaurant_id)),
        _gather(_dead_hour_items(restaurant_id)),
        _gather(_menu_dog_items(restaurant_id)),
        _gather(depletion_items(restaurant_id)),
        _gather(demand_forecast_items(restaurant_id)),
    )
    items: list[dict] = [it for group in results for it in group]
    acknowledgments: list[str] = []
    try:
        review = await review_and_record(restaurant_id, items)  # escalates items in place + records
        acknowledgments = review.get("acknowledgments", [])
    except Exception as e:
        log.warning("advisor_ledger_failed", error=str(e))
    awareness = None
    try:
        awareness = await _awareness_block(restaurant_id)
    except Exception as e:
        log.warning("advisor_awareness_failed", error=str(e))
    return {"items": _rank(items, top_n=5), "acknowledgments": acknowledgments,
            "awareness": awareness, "generated_at": None}
