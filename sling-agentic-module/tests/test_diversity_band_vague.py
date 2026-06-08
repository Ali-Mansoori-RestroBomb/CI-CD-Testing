import os
from src.services.finder.orchestrator import _diversity_band
from src.services.finder.ranking.assemble import is_vague
from src.models.finder import StructuredQuery


def _ranked(scores):
    return [{"finderSlug": f"s{i}", "_score": {"score": s}} for i, s in enumerate(scores)]


def test_is_vague_true_for_empty_query():
    assert is_vague(StructuredQuery(raw="good place in bandra")) is True


def test_is_vague_false_with_a_dish():
    q = StructuredQuery(raw="biryani", signature_dish_tokens=["biryani"])
    assert is_vague(q) is False


def test_vague_band_is_wider_under_flag(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    ranked = _ranked([1.0, 0.95, 0.92, 0.90, 0.88, 0.86])
    vague = StructuredQuery(raw="nice place")
    specific = StructuredQuery(raw="biryani", signature_dish_tokens=["biryani"])
    wide = _diversity_band(ranked, floor_strict=False, q=vague)
    tight = _diversity_band(ranked, floor_strict=False, q=specific)
    assert len(wide) > len(tight)


def test_band_v1_unchanged_when_flag_off(monkeypatch):
    monkeypatch.delenv("FINDER_RANKING_V2", raising=False)
    ranked = _ranked([1.0, 0.95, 0.92, 0.90, 0.88, 0.86])
    band = _diversity_band(ranked, floor_strict=False, q=StructuredQuery(raw="nice place"))
    assert len(band) <= 4
