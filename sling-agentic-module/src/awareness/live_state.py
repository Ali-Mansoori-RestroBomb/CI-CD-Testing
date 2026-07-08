# src/awareness/live_state.py
"""Live state — 'what's happening right now', interpreted THROUGH the learned profile.

Computed on demand from Mongo (open sessions + last-hour orders) + the Plan-1 operating profile.
The same live fact means different things per venue: a long-open spot is a forgotten tab at a
slot venue, a normal diner at a seat venue — that interpretation is the whole point.
"""

from datetime import datetime, timedelta, timezone

import structlog

from src.awareness.profile import get_profile
from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

FORGOTTEN_TAB_MIN = 20     # a SLOT spot open this long is likely a forgotten/abandoned tab
STALE_SEAT_MIN = 180       # a SEAT spot open this long is likely an unclosed session


def interpret_open_spot(minutes_open: float, spot_kind: str | None) -> dict | None:
    if spot_kind == "slot" and minutes_open >= FORGOTTEN_TAB_MIN:
        m = round(minutes_open)
        return {"kind": "forgotten_tab", "minutes": m,
                "message": f"Spot {m} min se open — bhula toh nahi? Close karo."}
    if spot_kind == "seat" and minutes_open >= STALE_SEAT_MIN:
        m = round(minutes_open)
        return {"kind": "stale_session", "minutes": m,
                "message": f"Table {m} min se open — session close karna bhool gaye?"}
    return None


def hour_pace(hour_orders: float, baseline_for_hour: float | None) -> str:
    if not baseline_for_hour or baseline_for_hour <= 0:
        return "unknown"
    ratio = hour_orders / baseline_for_hour
    if ratio >= 1.5:
        return "busy"
    if ratio <= 0.5:
        return "slow"
    return "normal"
