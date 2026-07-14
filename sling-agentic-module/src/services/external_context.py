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


from src.tools.owner_tools import _get_db, _parse_rid


async def _restaurant_city(restaurant_id: str) -> str | None:
    db = _get_db()
    if db is None:
        return None
    try:
        r = await db["restaurants"].find_one({"_id": _parse_rid(restaurant_id)}, {"city": 1})
        return (r or {}).get("city")
    except Exception:
        return None


def _classify_weather(temp_c: float, main: str) -> str:
    m = (main or "").lower()
    if "rain" in m or "drizzle" in m or "thunder" in m:
        return "rain"
    if temp_c >= 34:
        return "hot"
    if temp_c <= 12:
        return "cold"
    if "clear" in m:
        return "clear"
    return "other"


async def get_weather(restaurant_id: str) -> dict | None:
    # .env loads into the settings object, not os.environ — read settings first, env as fallback.
    try:
        from src.config.settings import settings
        key = settings.weather_api_key or os.environ.get("WEATHER_API_KEY")
    except Exception:
        key = os.environ.get("WEATHER_API_KEY")
    if not key:
        return None
    city = await _restaurant_city(restaurant_id)
    if not city:
        return None
    try:
        import httpx
        url = "https://api.openweathermap.org/data/2.5/weather"
        async with httpx.AsyncClient(timeout=6.0) as c:
            resp = await c.get(url, params={"q": f"{city},IN", "appid": key, "units": "metric"})
        if resp.status_code != 200:
            return None
        d = resp.json()
        temp = float(d["main"]["temp"])
        main = (d.get("weather") or [{}])[0].get("main", "")
        return {"temp_c": round(temp, 1), "condition": _classify_weather(temp, main), "desc": main}
    except Exception as e:
        log.warning("weather_fetch_failed", error=str(e)[:120])
        return None


async def get_external_context(restaurant_id: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    festival = get_festival_context(now.date(), within_days=3)
    weather = await get_weather(restaurant_id)
    return {"festival": festival, "weather": weather}
