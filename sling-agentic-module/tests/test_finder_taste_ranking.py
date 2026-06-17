from src.models.finder import StructuredQuery
from src.services.finder.orchestrator import _is_vague, _merge_taste
from src.services.finder.taste import Nudge


def test_is_vague_true_for_bare_query():
    assert _is_vague(StructuredQuery(raw="i'm hungry")) is True


def test_is_vague_false_when_cuisine_present():
    # "something cheesy" expands to cuisine_tokens upstream → NOT vague
    assert _is_vague(StructuredQuery(raw="something cheesy",
                                     cuisine_tokens=["italian"])) is False
    assert _is_vague(StructuredQuery(raw="biryani",
                                     signature_dish_tokens=["biryani"])) is False
    assert _is_vague(StructuredQuery(raw="malvani",
                                     specialty_cuisine_token="malvani")) is False


def test_merge_taste_applies_on_vague():
    q = _merge_taste(StructuredQuery(raw="i'm hungry"),
                     Nudge(prefer_cuisines=["bbq"], budget_lean="value"))
    assert q.prefer_cuisines == ["bbq"]
    assert q.budget_lean == "value"


def test_merge_taste_sits_out_on_explicit():
    q = _merge_taste(StructuredQuery(raw="cheesy", cuisine_tokens=["italian"]),
                     Nudge(prefer_cuisines=["bbq"], budget_lean="value"))
    assert q.prefer_cuisines == []      # explicit query → nudge ignored
    assert q.budget_lean is None


def test_merge_taste_never_sets_area():
    q = _merge_taste(StructuredQuery(raw="i'm hungry"),
                     Nudge(prefer_cuisines=["bbq"], budget_lean="value"))
    assert q.area is None               # location is GPS-only, never from memory
