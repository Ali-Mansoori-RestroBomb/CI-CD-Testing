from datetime import date
from src.services.external_context import get_festival_context

def test_festival_within_window():
    # Diwali 2026-11-08 is in the seed
    out = get_festival_context(date(2026, 11, 6), within_days=3)
    names = [f["name"] for f in out]
    assert "Diwali" in names
    diwali = [f for f in out if f["name"] == "Diwali"][0]
    assert diwali["days_away"] == 2 and diwali.get("food")

def test_festival_none_when_far():
    assert get_festival_context(date(2026, 6, 15), within_days=3) == []

def test_festival_today_is_zero_days():
    out = get_festival_context(date(2026, 11, 8), within_days=0)
    assert out and out[0]["name"] == "Diwali" and out[0]["days_away"] == 0

import asyncio
from unittest.mock import patch, AsyncMock
from src.services import external_context as EC

def test_weather_none_without_key(monkeypatch):
    monkeypatch.delenv("WEATHER_API_KEY", raising=False)
    async def go():
        return await EC.get_weather("r1")
    assert asyncio.run(go()) is None

def test_external_context_assembles(monkeypatch):
    from datetime import datetime, timezone
    monkeypatch.delenv("WEATHER_API_KEY", raising=False)   # weather None
    async def go():
        return await EC.get_external_context("r1", now=datetime(2026, 11, 7, 12, 0, tzinfo=timezone.utc))
    ctx = asyncio.run(go())
    assert "Diwali" in [f["name"] for f in ctx["festival"]]   # within 3 days
    assert ctx["weather"] is None                             # no key
