from src.services.finder.engine.types import Intent, LocationFrame, TurnUnderstanding, SearchAnchor, Candidate, RankResult

def test_defaults_allow_partial_construction():
    i = Intent(categories=["health food"])
    assert i.mood == [] and i.budget_max_inr is None and i.open_now is False
    t = TurnUnderstanding(turn_type="new_search", intent=i, location=LocationFrame())
    assert t.location.mode == "unspecified" and t.language == "en"
    a = SearchAnchor(lat=19.3, lng=72.8, mode="here", start_radius_km=1.5, max_radius_km=7.0)
    assert a.label is None
    assert RankResult().no_match is False and RankResult(no_match=True).pick is None
    assert Candidate(doc={"name":"x"}, distance_km=1.2).distance_km == 1.2
