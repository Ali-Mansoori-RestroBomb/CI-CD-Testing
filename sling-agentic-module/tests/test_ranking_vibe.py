from src.services.finder.ranking.vibe import vibe_fit, is_experiential
from src.models.finder import StructuredQuery


def _doc(ambience=None, serves_as=None, activities=None, indian_occasions=None,
         good_for_mood=None, noise_level=None, bar=False, outdoor=False,
         group_friendly=False, dj=False, live_music=False):
    return {"attributes": {
        "ambience": ambience or [], "serves_as": serves_as or [],
        "activities": activities or [], "indian_occasions": indian_occasions or [],
        "good_for_mood": good_for_mood or [], "noise_level": noise_level,
        "bar": bar, "outdoor": outdoor, "group_friendly": group_friendly,
        "dj": dj, "live_music": live_music,
    }}


def test_non_experiential_query_returns_zero():
    assert is_experiential(StructuredQuery(raw="biryani")) is False
    assert vibe_fit(_doc(ambience=["romantic"]), StructuredQuery(raw="biryani")) == 0.0


def test_romantic_date_rewards_intimate_over_loud():
    q = StructuredQuery(raw="romantic date", occasion="date", mood=["romantic"])
    intimate = _doc(ambience=["romantic", "cozy"], serves_as=["date_night"], noise_level="quiet")
    loud = _doc(ambience=["lively"], noise_level="loud", dj=True)
    assert vibe_fit(intimate, q) > 0.7
    assert vibe_fit(loud, q) < 0.4
    assert vibe_fit(intimate, q) > vibe_fit(loud, q)


def test_drinks_rewards_a_bar():
    q = StructuredQuery(raw="drinks with friends", occasion="drinks")
    assert vibe_fit(_doc(bar=True, ambience=["lively"]), q) > vibe_fit(_doc(bar=False), q)


def test_family_rewards_group_friendly():
    q = StructuredQuery(raw="family dinner", occasion="family")
    assert vibe_fit(_doc(group_friendly=True, ambience=["cozy"]), q) > vibe_fit(_doc(group_friendly=False), q)


def test_activity_match():
    q = StructuredQuery(raw="live music tonight", activity_tokens=["live_music"])
    assert is_experiential(q) is True
    assert vibe_fit(_doc(activities=["live_music"]), q) > vibe_fit(_doc(activities=["quiz_night"]), q)


def test_mood_overlap_with_ambience():
    q = StructuredQuery(raw="cozy aesthetic cafe vibe", mood=["cozy", "aesthetic"])
    assert vibe_fit(_doc(ambience=["cozy", "aesthetic"]), q) > vibe_fit(_doc(ambience=["lively"]), q)


def test_indian_occasion_match():
    q = StructuredQuery(raw="kids birthday", indian_occasion="kids_birthday")
    hit = _doc(indian_occasions=["kids_birthday"], group_friendly=True)
    miss = _doc(indian_occasions=["late_night_solo"])
    assert vibe_fit(hit, q) > vibe_fit(miss, q)


from src.services.finder.ranking.match import match_strength


def test_romantic_query_ranks_intimate_place_over_loud_bar():
    q = StructuredQuery(raw="romantic place in bandra", occasion="date", mood=["romantic"])
    intimate = _doc(ambience=["romantic", "intimate"], serves_as=["date_night"], noise_level="quiet")
    loud_bar = _doc(ambience=["lively"], bar=True, dj=True, noise_level="loud")
    assert match_strength(intimate, q) > match_strength(loud_bar, q)


def test_food_plus_vibe_modulates_not_gates():
    q = StructuredQuery(raw="romantic biryani place", signature_dish_tokens=["biryani"], occasion="date", mood=["romantic"])
    biryani_romantic = {"cuisines": ["biryani"], "attributes": {"must_try_dish": "biryani", "ambience": ["romantic"], "serves_as": ["date_night"]}}
    biryani_loud = {"cuisines": ["biryani"], "attributes": {"must_try_dish": "biryani", "ambience": ["lively"], "noise_level": "loud", "dj": True}}
    assert match_strength(biryani_romantic, q) > match_strength(biryani_loud, q)
    assert match_strength(biryani_loud, q) > 0.3
