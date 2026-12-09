"""Hero diversity — the same broad query shouldn't always show the identical
place; rotate among the top near-equal matches, seeded by device + day."""
from src.services.finder.orchestrator import _diversity_band, _pick_hero_index


def _doc(slug, score):
    return {"finderSlug": slug, "name": slug, "_score": {"score": score}}


def test_clear_single_winner_band_of_one():
    ranked = [_doc("a", 20.0), _doc("b", 12.0), _doc("c", 5.0)]
    assert [d["finderSlug"] for d in _diversity_band(ranked, False)] == ["a"]


def test_near_equal_matches_form_a_band():
    ranked = [_doc("a", 20.0), _doc("b", 19.0), _doc("c", 18.4), _doc("d", 10.0)]
    # within 10% of 20 → >= 18.0 → a, b, c (d falls out)
    assert [d["finderSlug"] for d in _diversity_band(ranked, False)] == ["a", "b", "c"]


def test_negative_top_score_no_rotation():
    ranked = [_doc("a", -2.0), _doc("b", -2.1)]
    assert [d["finderSlug"] for d in _diversity_band(ranked, False)] == ["a"]


def test_index_is_deterministic_per_device_day_and_in_range():
    assert _pick_hero_index("dev1", "2026-06-04", 1) == 0           # single → no rotation
    i = _pick_hero_index("dev1", "2026-06-04", 3)
    assert i == _pick_hero_index("dev1", "2026-06-04", 3)           # stable
    assert 0 <= i < 3


def test_varies_across_devices_and_days():
    by_device = {_pick_hero_index(f"dev{i}", "2026-06-04", 4) for i in range(30)}
    assert len(by_device) >= 2                                      # not everyone gets the same
    a = _pick_hero_index("dev1", "2026-06-04", 4)
    b = _pick_hero_index("dev1", "2026-06-11", 4)
    assert (a, b) == (_pick_hero_index("dev1", "2026-06-04", 4),
                      _pick_hero_index("dev1", "2026-06-11", 4))    # each day stable
