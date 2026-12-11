import os
from src.services.finder.orchestrator import (
    _diversity_band, DIVERSITY_BAND_FRAC, rotation_band, _ROTATION_BAND_MAX,
)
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


# ── Task 7 — rotation_band(specificity) ──────────────────────────────────────


def test_rotation_band_at_zero_equals_diversity_band_frac():
    """rotation_band(0.0) must equal the existing DIVERSITY_BAND_FRAC constant."""
    assert rotation_band(0.0) == DIVERSITY_BAND_FRAC


def test_rotation_band_at_one_is_at_least_0_88():
    """rotation_band(1.0) must reach ≥0.88 (tighter than vague-query band)."""
    assert rotation_band(1.0) >= 0.88


def test_rotation_band_monotonic_increase():
    """Band fraction must increase strictly with specificity."""
    values = [rotation_band(s) for s in [0.0, 0.2, 0.4, 0.6, 0.8, 1.0]]
    for i in range(len(values) - 1):
        assert values[i] < values[i + 1], (
            f"rotation_band not monotone at index {i}: {values}"
        )


def test_rotation_band_clamped_below_zero():
    """Negative specificity is clamped to 0.0."""
    assert rotation_band(-0.5) == rotation_band(0.0)


def test_rotation_band_clamped_above_one():
    """Specificity > 1.0 is clamped to 1.0."""
    assert rotation_band(1.5) == rotation_band(1.0)


def test_rotation_band_end_to_end_specificity_1_excludes_weak_candidate(monkeypatch):
    """End-to-end: with specificity=1.0 and scores [1.0, 0.8], only the 1.0
    candidate can ever appear in the rotation band.

    At specificity=1.0 band_frac ≥ 0.88, so score=0.8 (< 0.88 * 1.0) is
    below the threshold and must NOT be included in the band.
    """
    monkeypatch.setenv("FINDER_RANKING_V3", "1")
    monkeypatch.delenv("FINDER_RANKING_V2", raising=False)

    # Named dish query → specificity = 1.0
    q = StructuredQuery(raw="dal makhani", signature_dish_tokens=["dal makhani"])
    ranked = _ranked([1.0, 0.8])

    band = _diversity_band(ranked, floor_strict=False, q=q)
    band_slugs = [r["finderSlug"] for r in band]

    # Only the top candidate (score=1.0) should be in the band
    assert "s0" in band_slugs, "Top candidate must be in band"
    assert "s1" not in band_slugs, (
        f"Weak candidate (0.8 < 0.88*1.0) must NOT be in band at specificity=1.0; "
        f"band_frac={rotation_band(1.0):.3f}, band={band_slugs}"
    )


def test_rotation_band_v3_flag_off_uses_constant(monkeypatch):
    """v3 flag OFF: _diversity_band uses DIVERSITY_BAND_FRAC, not rotation_band."""
    monkeypatch.delenv("FINDER_RANKING_V3", raising=False)
    monkeypatch.delenv("FINDER_RANKING_V2", raising=False)

    # With a dish query + v3 OFF, the band should use the old constant (0.62).
    # Scores [1.0, 0.65] — 0.65 >= 0.62*1.0, so the old code WOULD include it.
    q = StructuredQuery(raw="dal makhani", signature_dish_tokens=["dal makhani"])
    ranked = _ranked([1.0, 0.65])
    band = _diversity_band(ranked, floor_strict=False, q=q)
    # The 0.65 candidate is included at old constant (0.62 * 1.0 = 0.62 ≤ 0.65)
    assert len(band) == 2, (
        f"Flag off: both candidates should be in band (0.65 >= 0.62); got {len(band)}"
    )
