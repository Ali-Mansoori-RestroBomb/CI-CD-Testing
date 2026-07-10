"""External context — Sling's awareness of the outside world (festivals + weather).

Festivals: a curated Indian calendar (deterministic). Weather: a keyed API by the restaurant's
city (graceful — None without a key/city). Consumed by the floor rush_prep signal (and later
predictive demand + marketing).
"""

import json
import os
from datetime import date, datetime, timezone
from pathlib import Path

import structlog

log = structlog.get_logger()

_FESTIVALS_PATH = Path(__file__).parent.parent / "data" / "indian_festivals.json"
_festivals_cache = None


def _load_festivals() -> list[dict]:
    global _festivals_cache
    if _festivals_cache is None:
        try:
            _festivals_cache = json.loads(_FESTIVALS_PATH.read_text())
        except Exception as e:
            log.warning("festivals_load_failed", error=str(e)[:120])
            _festivals_cache = []
    return _festivals_cache


def get_festival_context(today: date, within_days: int = 3) -> list[dict]:
    out = []
    for f in _load_festivals():
        try:
            fd = date.fromisoformat(f["date"])
        except Exception:
            continue
        days = (fd - today).days
        if 0 <= days <= within_days:
            out.append({**f, "days_away": days})
    out.sort(key=lambda x: x["days_away"])
    return out
