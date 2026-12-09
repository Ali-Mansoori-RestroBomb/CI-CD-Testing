from src.services.finder.orchestrator import _prioritize_clause
from src.models.finder import StructuredQuery


def test_prioritize_includes_vibe_signals():
    q = StructuredQuery(raw="romantic date night", occasion="date", mood=["romantic"], activity_tokens=["live_music"])
    clause = _prioritize_clause(q)
    blob = str(clause)
    assert "serves_as" in blob or "ambience" in blob or "activities" in blob


def test_prioritize_none_for_plain_vague():
    assert _prioritize_clause(StructuredQuery(raw="good place")) is None
