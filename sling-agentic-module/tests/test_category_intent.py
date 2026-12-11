"""Category-TYPE intents (healthy/protein, seafood, cafe, bbq, …) — understood
+ ranked. Regression: 'healthy + protein' returned a fine-dining sushi place."""
from src.services.finder.query_understanding import understand
from src.services.finder.scoring import _category_fit
from src.models.finder import StructuredQuery


def _ct(text):
    return understand(text, no_llm=True).cuisine_tokens


def test_health_intent_maps_to_health_cuisines():
    for q in ["something healthy", "high protein meal", "complete my calories",
              "low carb food", "i'm on a diet"]:
        assert "health food" in _ct(q), q


def test_other_category_intents():
    assert "seafood" in _ct("seafood near me")
    assert set(_ct("cafe to work from")) >= {"cafe", "coffee"}
    assert set(_ct("best chaat")) >= {"chaat", "street food"}
    assert set(_ct("barbecue")) >= {"barbecue", "grill"}
    assert "buffet" in _ct("buffet")


def test_category_intents_set_NO_dish_tokens():
    # dishes would trigger the hard signature_dishes filter (excludes un-enriched
    # spots); category matching must be cuisine-only.
    assert understand("high protein meal", no_llm=True).signature_dish_tokens == []
    assert understand("seafood near me", no_llm=True).signature_dish_tokens == []


def _q(tokens):
    return StructuredQuery(raw="x", cuisine_tokens=tokens)


def test_category_fit_lifts_the_matching_type():
    qh = _q(["health food", "salad", "healthy"])
    assert _category_fit({"cuisines": ["Health food restaurant"]}, qh) == 1.0
    assert _category_fit({"cuisines": ["Fine dining restaurant"]}, qh) == 0.0
    qs = _q(["seafood"])
    assert _category_fit({"cuisines": ["Seafood restaurant"]}, qs) == 1.0
    # broad cuisines (not category tokens) don't fire category_fit
    assert _category_fit({"cuisines": ["Italian restaurant"]}, _q(["italian"])) == 0.0


def test_category_fit_neutral_without_category_intent():
    assert _category_fit({"cuisines": ["Health food restaurant"]}, _q([])) == 0.0
