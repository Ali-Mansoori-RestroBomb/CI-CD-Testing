"""bar_fit — rank dedicated bars above restaurants-that-serve-alcohol on a
bar/beer ask."""
from src.services.finder.scoring import _bar_fit, BAR_CUISINE_RE
from src.models.finder import StructuredQuery


def _q(bar):
    return StructuredQuery(raw="drink beer near beach", bar_required=bar)


def test_dedicated_bar_cuisine_scores_full():
    assert _bar_fit({"cuisines": ["Bar", "Chinese restaurant"]}, _q(True)) == 1.0
    assert _bar_fit({"cuisines": ["Bar & grill", "Sports bar"]}, _q(True)) == 1.0
    assert _bar_fit({"cuisines": ["Brewery"]}, _q(True)) == 1.0


def test_restaurant_that_serves_alcohol_scores_zero():
    # Sesame-style: serves drinks but Google tags it a restaurant, not a bar.
    assert _bar_fit({"cuisines": ["Asian restaurant", "Japanese restaurant"]}, _q(True)) == 0.0


def test_neutral_without_bar_intent():
    assert _bar_fit({"cuisines": ["Bar"]}, _q(False)) == 0.0


def test_enrichment_fallback_when_no_bar_cuisine_tag():
    doc = {"cuisines": ["Restaurant"], "attributes": {"serves_as": ["drinks_bar"]}}
    assert _bar_fit(doc, _q(True)) == 0.6


def test_barbeque_is_not_a_bar():
    # \bbar\b must not match 'barbeque'/'barbecue'.
    assert not BAR_CUISINE_RE.search("Barbeque restaurant")
    assert not BAR_CUISINE_RE.search("Barbecue")
    assert BAR_CUISINE_RE.search("Cocktail bar")
