import asyncio
from src.services.finder import orchestrator, taste
from src.models.finder import StructuredQuery
from src.services.finder.taste import TasteProfile, Nudge


def test_recommend_observes_and_nudges_when_enabled(monkeypatch):
    seen = {}

    async def fake_observe(device_id, intent):
        seen["observed"] = device_id

    async def fake_load(device_id):
        return TasteProfile(device_id=device_id, cuisines={"bbq": 4},
                            budget_lean={"value": 4}, turn_count=5)

    captured = {}

    def fake_merge(q, nudge):
        captured["nudge"] = nudge
        return q

    monkeypatch.setattr(taste, "taste_enabled", lambda: True)
    monkeypatch.setattr(taste, "observe", fake_observe)
    monkeypatch.setattr(taste, "load", fake_load)
    monkeypatch.setattr(orchestrator, "_merge_taste", fake_merge)

    asyncio.run(orchestrator._apply_taste(
        StructuredQuery(raw="i'm hungry"), "dev-9"))
    assert seen["observed"] == "dev-9"
    assert captured["nudge"].prefer_cuisines == ["bbq"]


def test_apply_taste_noop_when_disabled(monkeypatch):
    monkeypatch.setattr(taste, "taste_enabled", lambda: False)
    # must return the query untouched and never touch the DB
    q = StructuredQuery(raw="i'm hungry")
    out = asyncio.run(orchestrator._apply_taste(q, "dev-9"))
    assert out is q
