"""
Training data — capture Sling brain inputs/outputs for future RestoBrain fine-tuning.
Fire-and-forget only; must not block HTTP responses.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any, Optional
from uuid import uuid4

from src.services.supabase_client import insert_training_data

logger = logging.getLogger(__name__)

FEATURE_PULSE = "pulse"
FEATURE_CHURN = "churn"
FEATURE_MENU_DOCTOR = "menu_doctor"
FEATURE_DEAD_HOUR = "dead_hour"
FEATURE_INVENTORY = "inventory_alerts"
FEATURE_ASK_TIER1 = "ask_tier1"
FEATURE_ASK_TIER2 = "ask_tier2"
FEATURE_MOOD = "mood"
FEATURE_CHAT = "chat"

_PII_KEYS = frozenset(
    {"phone", "phone_hash", "name", "email", "customer_name", "customername", "customer_phone"}
)


def _sanitize_input(data: dict | None) -> dict:
    if not isinstance(data, dict):
        return {}

    def walk(obj: Any) -> Any:
        if isinstance(obj, dict):
            out = {}
            for k, v in obj.items():
                if str(k).lower() in _PII_KEYS:
                    continue
                out[k] = walk(v)
            return out
        if isinstance(obj, list):
            return [walk(i) for i in obj]
        return obj

    return walk(data)


def _serialize_output(output: Any) -> dict:
    if isinstance(output, dict):
        return output
    if hasattr(output, "model_dump"):
        try:
            return output.model_dump()
        except Exception:
            return {"value": str(output)}
    if hasattr(output, "__dict__"):
        try:
            return {k: v for k, v in output.__dict__.items() if not k.startswith("_")}
        except Exception:
            return {"value": str(output)}
    try:
        return {"value": json.loads(json.dumps(output, default=str))}
    except Exception:
        return {"value": str(output)}


async def log_training_example(
    restaurant_id: str,
    feature: str,
    input_data: dict,
    sling_output: Any,
    model_used: str,
    restaurant_segment: Optional[str] = None,
    city: Optional[str] = None,
) -> None:
    try:
        row = {
            "id": str(uuid4()),
            "restaurant_id": str(restaurant_id),
            "feature": feature,
            "input": _sanitize_input(input_data),
            "sling_output": _serialize_output(sling_output),
            "model_used": model_used,
            "restaurant_segment": restaurant_segment,
            "city": city,
            "created_at": datetime.now(timezone.utc),
        }
        await insert_training_data(row)
    except Exception as e:
        logger.error("[training_data] log_training_example failed for %s: %s", feature, e)
