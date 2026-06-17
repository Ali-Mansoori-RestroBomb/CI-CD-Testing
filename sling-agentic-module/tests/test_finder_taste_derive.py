from src.services.finder.taste import (
    TasteProfile, derive_nudge, taste_hint, is_known,
)


def _profile(**kw):
    base = dict(device_id="d", turn_count=5)
    base.update(kw)
    return TasteProfile(**base)


def test_derive_nudge_picks_dominant_cuisine_and_budget():
    p = _profile(cuisines={"bbq": 5, "cafe": 1}, budget_lean={"value": 4, "mid": 1})
    n = derive_nudge(p)
    assert n.prefer_cuisines[0] == "bbq"
    assert n.budget_lean == "value"
    assert not hasattr(n, "prefer_areas")  # area is never a ranking nudge


def test_derive_nudge_empty_on_thin_data():
    n = derive_nudge(_profile(cuisines={"bbq": 1}, budget_lean={}))
    assert n.prefer_cuisines == []        # below the floor
    assert n.budget_lean is None


def test_derive_nudge_none_profile():
    n = derive_nudge(None)
    assert n.prefer_cuisines == [] and n.budget_lean is None


def test_taste_hint_compact_string():
    p = _profile(dietary=["veg"], cuisines={"cafe": 4}, areas={"mahavir nagar": 6},
                 budget_lean={"value": 5})
    h = taste_hint(p)
    assert "veg" in h and "mahavir nagar" in h.lower()


def test_taste_hint_empty_when_thin():
    assert taste_hint(_profile(turn_count=1)) == ""
    assert taste_hint(None) == ""


def test_is_known_requires_turns_and_signal():
    assert is_known(_profile(turn_count=3, cuisines={"bbq": 3})) is True
    assert is_known(_profile(turn_count=2, cuisines={"bbq": 3})) is False  # too few turns
    assert is_known(_profile(turn_count=9, cuisines={"bbq": 1})) is False  # no dominant signal
    assert is_known(None) is False
