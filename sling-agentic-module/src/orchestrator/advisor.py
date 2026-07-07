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
