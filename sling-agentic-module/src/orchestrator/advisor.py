"""Sling Advisor — composes cheap live signals into a ranked 'what needs you today' list.

Deterministic: signals from Mongo reads, warm Hinglish templates, no per-item LLM. Each item may
carry a one-tap action (a Phase-2 write tool + prefilled params) executed via /brain/ask/confirm.
"""

import math

import structlog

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
        items.append({
            "id": f"stock:{ing.get('id') or ing.get('name')}",
            "category": "stock",
            "title": (f"⚠️ {ing['name']} khatam ({cur} {ing.get('unit','')}) — reorder karo, warna dishes ruk jayengi"
                      if out else f"{ing['name']} kam hai ({cur}/{mn} {ing.get('unit','')}) — top up kar lo"),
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
