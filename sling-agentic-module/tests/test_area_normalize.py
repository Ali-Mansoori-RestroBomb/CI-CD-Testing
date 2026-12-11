import asyncio
from src.services.finder import orchestrator, locations


async def _coro(v):
    return v


def test_normalize_area_resolves_alias(monkeypatch):
    monkeypatch.setattr(locations, "known_areas",
                        lambda: _coro(["bandra kurla complex", "andheri west"]))
    out = asyncio.get_event_loop().run_until_complete(orchestrator._normalize_area("bkc"))
    assert out == "bandra kurla complex"


def test_normalize_area_keeps_unknown(monkeypatch):
    monkeypatch.setattr(locations, "known_areas", lambda: _coro(["colaba"]))
    out = asyncio.get_event_loop().run_until_complete(orchestrator._normalize_area("zzznowhere"))
    assert out == "zzznowhere"


def test_normalize_area_none(monkeypatch):
    out = asyncio.get_event_loop().run_until_complete(orchestrator._normalize_area(None))
    assert out is None
